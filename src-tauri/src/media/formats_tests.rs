//! Opt-in codec tests. Set FFMPEG to the binary if it is not on PATH, then run
//! cargo test --lib media::formats_tests -- --ignored --nocapture
//! Only the fixture generator uses FFmpeg. The real import path uses Symphonia.

use super::{decode, open_wav};
use std::{env, fs, path::PathBuf, process::Command};

struct Fixtures(PathBuf);

impl Fixtures {
    fn new() -> Self {
        let root = env::temp_dir().join(format!("meetscribe-codecs-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        Self(root)
    }

    fn generate(&self, extension: &str, audio_codec: &str, video: bool) -> PathBuf {
        let input = self.0.join(format!("stereo source.{extension}"));
        let mut ffmpeg = Command::new(env::var_os("FFMPEG").unwrap_or_else(|| "ffmpeg".into()));
        ffmpeg.args(["-hide_banner", "-nostdin", "-loglevel", "error", "-n"]);
        if video {
            ffmpeg.args(["-f", "lavfi", "-i", "color=c=black:s=96x64:r=8:d=1.25"]);
        }
        // Different tones in each channel catch both wrong-rate decoding and
        // accidentally dropping one side of the stereo stream during downmix.
        ffmpeg.args([
            "-f",
            "lavfi",
            "-i",
            "aevalsrc=0.2*sin(2*PI*440*t)|0.2*sin(2*PI*880*t):s=48000:d=1.25",
        ]);
        if video {
            // Map the video first: decode() must select the second (AAC) track.
            ffmpeg.args(["-map", "0:v:0", "-map", "1:a:0", "-c:v", "mpeg4"]);
        }
        ffmpeg.args(["-ar", "48000", "-ac", "2", "-c:a", audio_codec]);
        if audio_codec != "pcm_s16le" {
            ffmpeg.args(["-b:a", "160k"]);
        }
        let result = ffmpeg
            .arg(&input)
            .output()
            .expect("set FFMPEG to an FFmpeg executable");
        assert!(
            result.status.success(),
            "FFmpeg {extension}: {}",
            String::from_utf8_lossy(&result.stderr)
        );
        input
    }
}

impl Drop for Fixtures {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn amplitude(samples: &[f64], hz: f64) -> f64 {
    let (mut re, mut im) = (0.0, 0.0);
    for (index, sample) in samples.iter().enumerate() {
        let phase = std::f64::consts::TAU * hz * index as f64 / 16_000.0;
        re += sample * phase.cos();
        im += sample * phase.sin();
    }
    2.0 * re.hypot(im) / samples.len() as f64
}

fn check_format(extension: &str, codec: &str, video: bool) {
    let temp = Fixtures::new();
    let source = temp.generate(extension, codec, video);
    let before = fs::read(&source).unwrap();
    let output = temp.0.join("normalized.wav");
    let mut progress = Vec::new();
    let duration = decode(&source, &output, |percent| {
        progress.push(percent);
        Ok(())
    })
    .unwrap_or_else(|error| panic!("{extension} decode failed: {error}"));
    assert!(!progress.is_empty());
    assert!(progress.windows(2).all(|pair| pair[0] <= pair[1]));
    assert!(progress.iter().all(|p| *p <= 99));
    assert!(
        before == fs::read(&source).unwrap(),
        "{extension} source changed"
    );
    // open_wav checks the same PCM, 16 kHz, 16-bit mono format used by playback.
    let (_, file_size) = open_wav(output.to_str().unwrap()).unwrap();
    let wave = fs::read(&output).unwrap();
    let declared_data_bytes = u32::from_le_bytes(wave[40..44].try_into().unwrap()) as u64;
    assert_eq!(declared_data_bytes + 44, file_size);
    assert_eq!(duration, declared_data_bytes / 32);
    // Lossy codecs may add a small number of priming and trailing samples.
    assert!(
        duration.abs_diff(1250) <= if codec == "pcm_s16le" { 1 } else { 80 },
        "{extension} returned {duration} ms"
    );
    let samples: Vec<f64> = wave[44..]
        .chunks_exact(2)
        .map(|pair| i16::from_le_bytes([pair[0], pair[1]]) as f64 / 32768.0)
        .skip(4000)
        .take(8000)
        .collect();
    let low = amplitude(&samples, 440.0);
    let high = amplitude(&samples, 880.0);
    eprintln!("{extension}: {duration} ms, {declared_data_bytes} bytes PCM, 440/880 Hz amplitudes {low:.4}/{high:.4}");
    assert!((0.06..0.14).contains(&low) && (0.06..0.14).contains(&high));
    assert!(amplitude(&samples, 660.0) < 0.01);
}

#[test]
#[ignore = "requires ffmpeg"]
fn import_stereo_pcm_wav_48k() {
    check_format("wav", "pcm_s16le", false);
}

#[test]
#[ignore = "requires ffmpeg"]
fn import_stereo_mp3() {
    check_format("mp3", "libmp3lame", false);
}

#[test]
#[ignore = "requires ffmpeg"]
fn import_aac_m4a() {
    check_format("m4a", "aac", false);
}

#[test]
#[ignore = "requires ffmpeg"]
fn import_mp4_with_video_and_aac() {
    check_format("mp4", "aac", true);
}
