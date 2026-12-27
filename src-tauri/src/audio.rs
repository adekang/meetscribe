use crate::models::{AudioDeviceInfo, AudioDeviceList};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Device, SampleFormat, StreamConfig};
use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

pub const TARGET_SAMPLE_RATE: u32 = 16_000;
/// 100ms of 16kHz 16-bit mono PCM = 1600 samples = 3200 bytes.
pub const FRAME_SAMPLES_100MS: usize = 1600;
const MAX_RING_SAMPLES: usize = TARGET_SAMPLE_RATE as usize * 3; // cap at 3s backlog

/// Enumerate Windows WASAPI output (for loopback) and input (microphone) devices.
pub fn list_audio_devices() -> AudioDeviceList {
    let host = cpal::default_host();

    let default_out_name = host
        .default_output_device()
        .and_then(|d| d.name().ok())
        .unwrap_or_default();
    let default_in_name = host
        .default_input_device()
        .and_then(|d| d.name().ok())
        .unwrap_or_default();

    let mut outputs = Vec::new();
    if let Ok(devs) = host.output_devices() {
        for dev in devs {
            if let Ok(name) = dev.name() {
                outputs.push(AudioDeviceInfo {
                    is_default: !default_out_name.is_empty() && name == default_out_name,
                    name,
                });
            }
        }
    }

    let mut inputs = Vec::new();
    if let Ok(devs) = host.input_devices() {
        for dev in devs {
            if let Ok(name) = dev.name() {
                inputs.push(AudioDeviceInfo {
                    is_default: !default_in_name.is_empty() && name == default_in_name,
                    name,
                });
            }
        }
    }

    AudioDeviceList { outputs, inputs }
}

/// Stateful linear resampler from arbitrary device sample rate -> 16kHz mono i16.
pub(crate) struct LinearResampler {
    ratio: f64,
    phase: f64,
    prev_sample: f32,
    has_prev: bool,
    epoch: u32,
}

impl LinearResampler {
    pub(crate) fn new(input_rate: u32, output_rate: u32) -> Self {
        Self {
            ratio: input_rate as f64 / output_rate as f64,
            phase: 0.0,
            prev_sample: 0.0,
            has_prev: false,
            epoch: 0,
        }
    }

    pub(crate) fn process(&mut self, mono_in: &[f32], out: &mut Vec<i16>) {
        if mono_in.is_empty() {
            return;
        }
        if !self.has_prev {
            self.prev_sample = mono_in[0];
            self.has_prev = true;
        }

        let len = mono_in.len();
        while self.phase < len as f64 {
            let idx = self.phase.floor() as isize;
            let frac = (self.phase - idx as f64) as f32;
            let s0 = if idx <= 0 {
                self.prev_sample
            } else {
                mono_in[(idx as usize - 1).min(len - 1)]
            };
            let s1 = mono_in[(idx.max(0) as usize).min(len - 1)];
            let sample = s0 + (s1 - s0) * frac;
            let clamped = (sample.clamp(-1.0, 1.0) * 32767.0) as i16;
            out.push(clamped);
            self.phase += self.ratio;
        }

        self.phase -= len as f64;
        self.prev_sample = *mono_in.last().unwrap_or(&0.0);
    }
}

pub struct SharedAudioChannel {
    ring: Mutex<VecDeque<i16>>,
    level_bits: AtomicU32, // f32 stored as bits in [0.0, 1.0]
    epoch: AtomicU32,      // even = active, odd = paused
    error: Mutex<Option<String>>,
}

impl SharedAudioChannel {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            ring: Mutex::new(VecDeque::with_capacity(FRAME_SAMPLES_100MS * 4)),
            level_bits: AtomicU32::new(0),
            epoch: AtomicU32::new(0),
            error: Mutex::new(None),
        })
    }

    pub fn set_paused(&self, paused: bool) {
        let mut ring = self.ring.lock().unwrap();
        if self.epoch.load(Ordering::Acquire).is_multiple_of(2) == paused {
            self.epoch.fetch_add(1, Ordering::AcqRel);
            ring.clear();
            self.level_bits.store(0, Ordering::Relaxed);
        }
    }

    pub fn take_error(&self) -> Option<String> {
        self.error.lock().unwrap().take()
    }

    fn push_samples(&self, epoch: u32, samples: &[i16], rms: f32) {
        let mut ring = self.ring.lock().unwrap();
        if !epoch.is_multiple_of(2) || self.epoch.load(Ordering::Acquire) != epoch {
            return;
        }
        self.level_bits
            .store(rms.clamp(0.0, 1.0).to_bits(), Ordering::Relaxed);
        for &s in samples {
            ring.push_back(s);
        }
        if ring.len() > MAX_RING_SAMPLES {
            let excess = ring.len() - MAX_RING_SAMPLES;
            ring.drain(..excess);
            *self.error.lock().unwrap() = Some("音频缓冲区已满，部分声音可能丢失".into());
        }
    }

    /// Pop exactly `count` samples, padding with silence zeros when WASAPI loopback is idle.
    pub fn pop_frame_padded(&self, count: usize) -> (Vec<i16>, f32) {
        let mut ring = self.ring.lock().unwrap();
        let available = ring.len();
        let mut out = Vec::with_capacity(count);
        if available >= count {
            for _ in 0..count {
                if let Some(s) = ring.pop_front() {
                    out.push(s);
                }
            }
            let level = f32::from_bits(self.level_bits.load(Ordering::Relaxed));
            (out, level)
        } else {
            for _ in 0..available {
                if let Some(s) = ring.pop_front() {
                    out.push(s);
                }
            }
            out.resize(count, 0);
            if available == 0 {
                // Decay visual meter smoothly when completely silent
                let prev = f32::from_bits(self.level_bits.load(Ordering::Relaxed));
                let next = prev * 0.55;
                self.level_bits.store(next.to_bits(), Ordering::Relaxed);
                (out, next)
            } else {
                let level = f32::from_bits(self.level_bits.load(Ordering::Relaxed));
                (out, level)
            }
        }
    }
}

pub struct CaptureHandle {
    stop_flag: Arc<AtomicBool>,
    join_handle: Option<JoinHandle<()>>,
    pub channel_buf: Arc<SharedAudioChannel>,
}

impl CaptureHandle {
    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::Relaxed);
        if let Some(h) = self.join_handle.take() {
            let _ = h.join();
        }
    }
}

impl Drop for CaptureHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

fn find_output_device(preferred_name: &str) -> Result<Device, String> {
    let host = cpal::default_host();
    let trimmed = preferred_name.trim();
    if !trimmed.is_empty() {
        if let Ok(devs) = host.output_devices() {
            for dev in devs {
                if dev.name().ok().as_deref() == Some(trimmed) {
                    return Ok(dev);
                }
            }
        }
        return Err(format!(
            "找不到已选播放设备「{trimmed}」，请重新选择或跟随系统默认设备"
        ));
    }
    host.default_output_device()
        .ok_or_else(|| "未检测到可用的 Windows 音频输出设备（无法采集系统声音）。".to_string())
}

fn find_input_device(preferred_name: &str) -> Result<Device, String> {
    let host = cpal::default_host();
    let trimmed = preferred_name.trim();
    if !trimmed.is_empty() {
        if let Ok(devs) = host.input_devices() {
            for dev in devs {
                if dev.name().ok().as_deref() == Some(trimmed) {
                    return Ok(dev);
                }
            }
        }
        return Err(format!(
            "找不到已选麦克风「{trimmed}」，请重新选择或跟随系统默认设备"
        ));
    }
    host.default_input_device()
        .ok_or_else(|| "未检测到可用的麦克风输入设备。".to_string())
}

/// Start native Windows WASAPI Loopback capture on a playback device.
/// In `cpal` on Windows WASAPI, calling `build_input_stream` on an output Device
/// transparently opens a WASAPI Loopback stream without any virtual sound card!
pub fn start_system_loopback(device_name: String) -> Result<CaptureHandle, String> {
    start_cpal_capture(true, device_name)
}

/// Start native microphone input capture via WASAPI.
pub fn start_mic_capture(device_name: String) -> Result<CaptureHandle, String> {
    start_cpal_capture(false, device_name)
}

fn start_cpal_capture(is_loopback: bool, device_name: String) -> Result<CaptureHandle, String> {
    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop_flag);
    let channel_buf = SharedAudioChannel::new();
    let buf_clone = Arc::clone(&channel_buf);

    let (init_tx, init_rx) = std::sync::mpsc::channel::<Result<(), String>>();

    let join_handle = thread::spawn(move || {
        let device = if is_loopback {
            find_output_device(&device_name)
        } else {
            find_input_device(&device_name)
        };

        let device = match device {
            Ok(d) => d,
            Err(e) => {
                let _ = init_tx.send(Err(e));
                return;
            }
        };

        let supported_config = if is_loopback {
            device
                .default_output_config()
                .map_err(|e| format!("获取系统音频默认配置失败: {e}"))
        } else {
            device
                .default_input_config()
                .map_err(|e| format!("获取麦克风默认配置失败: {e}"))
        };

        let supported_config = match supported_config {
            Ok(c) => c,
            Err(e) => {
                let _ = init_tx.send(Err(e));
                return;
            }
        };

        let sample_format = supported_config.sample_format();
        let config: StreamConfig = supported_config.into();
        let channels = config.channels.max(1) as usize;
        let input_rate = config.sample_rate.0;

        let resampler = Arc::new(Mutex::new(LinearResampler::new(
            input_rate,
            TARGET_SAMPLE_RATE,
        )));

        let err_label = if is_loopback {
            "系统音频回环"
        } else {
            "麦克风"
        };
        let err_buf = Arc::clone(&buf_clone);
        let err_fn = move |err: cpal::StreamError| {
            *err_buf.error.lock().unwrap() =
                Some(format!("{err_label}采集异常，请检查设备。{err}"));
        };

        let stream_result = match sample_format {
            SampleFormat::F32 => {
                let res = Arc::clone(&resampler);
                let out_buf = Arc::clone(&buf_clone);
                device.build_input_stream(
                    &config,
                    move |data: &[f32], _| {
                        ingest_f32(data, channels, &res, &out_buf);
                    },
                    err_fn,
                    None,
                )
            }
            SampleFormat::I16 => {
                let res = Arc::clone(&resampler);
                let out_buf = Arc::clone(&buf_clone);
                device.build_input_stream(
                    &config,
                    move |data: &[i16], _| {
                        let floats: Vec<f32> = data.iter().map(|&s| s as f32 / 32768.0).collect();
                        ingest_f32(&floats, channels, &res, &out_buf);
                    },
                    err_fn,
                    None,
                )
            }
            SampleFormat::U16 => {
                let res = Arc::clone(&resampler);
                let out_buf = Arc::clone(&buf_clone);
                device.build_input_stream(
                    &config,
                    move |data: &[u16], _| {
                        let floats: Vec<f32> = data
                            .iter()
                            .map(|&s| (s as f32 - 32768.0) / 32768.0)
                            .collect();
                        ingest_f32(&floats, channels, &res, &out_buf);
                    },
                    err_fn,
                    None,
                )
            }
            _other => Err(cpal::BuildStreamError::StreamConfigNotSupported),
        };

        let stream = match stream_result {
            Ok(s) => s,
            Err(e) => {
                let _ = init_tx.send(Err(format!("打开{err_label}音频流失败: {e}")));
                return;
            }
        };

        if let Err(e) = stream.play() {
            let _ = init_tx.send(Err(format!("启动{err_label}采集失败: {e}")));
            return;
        }

        let _ = init_tx.send(Ok(()));

        while !stop_clone.load(Ordering::Relaxed) {
            thread::sleep(Duration::from_millis(40));
        }

        drop(stream);
    });

    match init_rx.recv_timeout(Duration::from_secs(5)) {
        Ok(Ok(())) => Ok(CaptureHandle {
            stop_flag,
            join_handle: Some(join_handle),
            channel_buf,
        }),
        Ok(Err(e)) => {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = join_handle.join();
            Err(e)
        }
        Err(_) => {
            stop_flag.store(true, Ordering::Relaxed);
            Err("初始化 Windows 音频设备超时".to_string())
        }
    }
}

fn ingest_f32(
    interleaved: &[f32],
    channels: usize,
    resampler: &Arc<Mutex<LinearResampler>>,
    out_buf: &Arc<SharedAudioChannel>,
) {
    let epoch = out_buf.epoch.load(Ordering::Acquire);
    if interleaved.is_empty() || !epoch.is_multiple_of(2) {
        return;
    }
    let frames = interleaved.len() / channels;
    if frames == 0 {
        return;
    }
    let mut mono = Vec::with_capacity(frames);
    let mut sq_sum = 0.0f64;
    for f in 0..frames {
        let mut sum = 0.0f32;
        for c in 0..channels {
            sum += interleaved[f * channels + c];
        }
        let m = sum / channels as f32;
        sq_sum += (m as f64) * (m as f64);
        mono.push(m);
    }
    let rms = ((sq_sum / frames as f64).sqrt() as f32 * 4.2).clamp(0.0, 1.0);

    let mut pcm16 = Vec::with_capacity(frames / 2 + 16);
    if let Ok(mut rs) = resampler.lock() {
        if rs.epoch != epoch {
            // The first hardware callback after resume can span the pause boundary.
            rs.epoch = epoch;
            rs.phase = 0.0;
            rs.has_prev = false;
            return;
        }
        rs.process(&mono, &mut pcm16);
    }
    if !pcm16.is_empty() {
        out_buf.push_samples(epoch, &pcm16, rms);
    }
}

pub fn samples_to_pcm_le_bytes(samples: &[i16]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(samples.len() * 2);
    for &s in samples {
        bytes.extend_from_slice(&s.to_le_bytes());
    }
    bytes
}

/// Streaming 16kHz 16-bit signed LE Mono WAV writer with crash-safe periodic header syncing.
pub struct StreamingWavWriter {
    file: Option<File>,
    pub file_path: PathBuf,
    data_bytes: u32,
    last_sync_bytes: u32,
    sample_rate: u32,
}

impl StreamingWavWriter {
    pub fn create(path: &Path, sample_rate: u32) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建录音目录失败: {e}"))?;
        }
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(path)
            .map_err(|e| format!("创建 WAV 文件失败: {e}"))?;

        let header = build_wav_header(sample_rate, 1, 16, 0);
        if let Err(e) = file.write_all(&header) {
            drop(file);
            // create_new above guarantees that this is our incomplete, empty recording.
            let _ = fs::remove_file(path);
            return Err(format!("写入 WAV 头失败: {e}"));
        }

        Ok(Self {
            file: Some(file),
            file_path: path.to_path_buf(),
            data_bytes: 0,
            last_sync_bytes: 0,
            sample_rate,
        })
    }

    pub fn write_pcm(&mut self, bytes: &[u8]) -> Result<(), String> {
        let file = self.file.as_mut().ok_or("录音文件已关闭")?;
        if bytes.len() > (u32::MAX - 36) as usize - self.data_bytes as usize {
            return Err("录音文件达到 WAV 容量上限，请开始新录音".into());
        }
        file.write_all(bytes)
            .map_err(|e| format!("录音写入失败，请检查磁盘空间。{e}"))?;
        self.data_bytes += bytes.len() as u32;
        if self.data_bytes - self.last_sync_bytes >= 320_000 {
            self.sync_header()
                .map_err(|e| format!("录音索引保存失败。{e}"))?;
        }
        Ok(())
    }

    fn sync_header(&mut self) -> Result<(), std::io::Error> {
        if let Some(file) = self.file.as_mut() {
            let pos = file.stream_position()?;
            file.seek(SeekFrom::Start(0))?;
            let header = build_wav_header(self.sample_rate, 1, 16, self.data_bytes);
            file.write_all(&header)?;
            file.seek(SeekFrom::Start(pos))?;
            self.last_sync_bytes = self.data_bytes;
        }
        Ok(())
    }

    pub fn finish(&mut self) -> Result<(PathBuf, u32), String> {
        self.sync_header()
            .map_err(|e| format!("录音索引保存失败。{e}"))?;
        if let Some(mut f) = self.file.take() {
            f.flush()
                .and_then(|_| f.sync_all())
                .map_err(|e| format!("录音保存失败。{e}"))?;
        }
        Ok((self.file_path.clone(), self.data_bytes))
    }
}

impl Drop for StreamingWavWriter {
    fn drop(&mut self) {
        let _ = self.finish();
    }
}

fn build_wav_header(sample_rate: u32, channels: u16, bits: u16, data_size: u32) -> [u8; 44] {
    let byte_rate = sample_rate * channels as u32 * (bits as u32 / 8);
    let block_align = channels * (bits / 8);
    let mut h = [0u8; 44];
    h[0..4].copy_from_slice(b"RIFF");
    h[4..8].copy_from_slice(&(36u32.saturating_add(data_size)).to_le_bytes());
    h[8..12].copy_from_slice(b"WAVE");
    h[12..16].copy_from_slice(b"fmt ");
    h[16..20].copy_from_slice(&16u32.to_le_bytes());
    h[20..22].copy_from_slice(&1u16.to_le_bytes());
    h[22..24].copy_from_slice(&channels.to_le_bytes());
    h[24..28].copy_from_slice(&sample_rate.to_le_bytes());
    h[28..32].copy_from_slice(&byte_rate.to_le_bytes());
    h[32..34].copy_from_slice(&block_align.to_le_bytes());
    h[34..36].copy_from_slice(&bits.to_le_bytes());
    h[36..40].copy_from_slice(b"data");
    h[40..44].copy_from_slice(&data_size.to_le_bytes());
    h
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resampler_48k_to_16k_ratio() {
        let mut rs = LinearResampler::new(48_000, 16_000);
        let input = vec![0.5f32; 4800]; // 100ms @ 48kHz
        let mut out = Vec::new();
        rs.process(&input, &mut out);
        assert_eq!(out.len(), 1600);
        assert!(out[100] > 16000 && out[100] < 16500);
    }

    #[test]
    fn test_windows_wasapi_device_enumeration() {
        let devices = list_audio_devices();
        println!(
            "WASAPI outputs ({}): {:?}",
            devices.outputs.len(),
            devices.outputs.iter().map(|d| &d.name).collect::<Vec<_>>()
        );
        println!(
            "WASAPI inputs ({}): {:?}",
            devices.inputs.len(),
            devices.inputs.iter().map(|d| &d.name).collect::<Vec<_>>()
        );
    }

    #[test]
    fn test_streaming_wav_writer_header() {
        let tmp = std::env::temp_dir().join(format!("meetscribe_{}.wav", uuid::Uuid::new_v4()));
        {
            let mut w = StreamingWavWriter::create(&tmp, 16_000).expect("create wav");
            let samples = vec![1000i16; 1600];
            w.write_pcm(&samples_to_pcm_le_bytes(&samples)).unwrap();
            let (_, bytes) = w.finish().unwrap();
            assert_eq!(bytes, 3200);
        }
        assert!(StreamingWavWriter::create(&tmp, 16_000).is_err());
        let raw = fs::read(&tmp).expect("read wav");
        assert_eq!(&raw[0..4], b"RIFF");
        assert_eq!(&raw[8..12], b"WAVE");
        assert_eq!(
            u32::from_le_bytes([raw[40], raw[41], raw[42], raw[43]]),
            3200
        );
        assert_eq!(raw.len(), 44 + 3200);
        let _ = fs::remove_file(&tmp);
    }

    #[test]
    fn pause_discards_buffered_paused_and_inflight_samples() {
        let channel = SharedAudioChannel::new();
        channel.push_samples(0, &[1, 2], 0.7);
        channel.set_paused(true);
        channel.push_samples(1, &[3, 4], 0.8);
        channel.set_paused(false);
        channel.push_samples(0, &[5, 6], 0.9);
        assert_eq!(channel.pop_frame_padded(4), (vec![0; 4], 0.0));
        channel.push_samples(2, &[7, 8], 0.6);
        assert_eq!(channel.pop_frame_padded(2).0, vec![7, 8]);
    }
}
