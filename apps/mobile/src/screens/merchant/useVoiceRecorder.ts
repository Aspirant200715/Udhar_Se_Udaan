import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { File } from 'expo-file-system';
import type { VoiceExtraction } from '@udaan/shared';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';

// Just under 30 s: Sarvam and Gnani both reject clips longer than 30 s, and the stop is not instant.
const VOICE_LIMIT_MS = 29_000;
const AUDIO_BASE64_LIMIT = 900_000;
const MIN_RECORDING_MS = 600;

export function useVoiceRecorder(language: string, disabled: boolean) {
  const { t } = useI18n();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 250);
  const recordingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppingRecording = useRef(false);
  const recordingActive = useRef(false);
  const recordPressHeld = useRef(false);
  const recordStartedAt = useRef(0);
  const [recording, setRecording] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [extraction, setExtraction] = useState<VoiceExtraction | null>(null);

  const stopRecording = useCallback(async (autoStopped = false) => {
    if (stoppingRecording.current || !recordingActive.current) return;
    stoppingRecording.current = true;
    recordingActive.current = false;
    if (recordingTimer.current) clearTimeout(recordingTimer.current);
    setRecording(false);
    setVoiceBusy(true);
    setVoiceError(null);
    try {
      await recorder.stop();
      // A tap, not a hold: nothing useful was said, so don't send an empty clip to the provider.
      if (Date.now() - recordStartedAt.current < MIN_RECORDING_MS) {
        setVoiceError(t('Hold the button while you speak, then let go.'));
        return;
      }
      const uri = recorder.uri;
      if (!uri) throw new Error('Recording is unavailable');
      const audioBase64 = await new File(uri).base64();
      if (audioBase64.length > AUDIO_BASE64_LIMIT) {
        throw new Error('This recording is too large to upload. Try a shorter recording or enter it manually.');
      }
      const response = await api<VoiceExtraction>('/v1/voice/extract', {
        method: 'POST',
        body: { audioBase64, mimeType: 'audio/m4a', languageHint: language },
      });
      if (!response.ok) throw new Error(response.error.message);
      setExtraction(response.data);
      if (autoStopped) setVoiceError(t('Recording stopped at 30 seconds. Review the transcript before saving.'));
    } catch (error) {
      setVoiceError(t(error instanceof Error ? error.message : 'Voice extraction failed. Enter the transaction manually.'));
    } finally {
      setVoiceBusy(false);
      stoppingRecording.current = false;
      try {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      } catch {
        // Ignore audio-mode cleanup failure; the next recording reconfigures it.
      }
    }
  }, [language, recorder]);

  const startRecording = useCallback(async () => {
    if (recording || voiceBusy || disabled) return;
    setVoiceError(null);
    setExtraction(null);
    stoppingRecording.current = false;
    try {
      const before = await AudioModule.getRecordingPermissionsAsync();
      if (!before.granted) {
        // The system prompt takes over this press; record on the next one.
        const permission = await AudioModule.requestRecordingPermissionsAsync();
        setVoiceError(permission.granted
          ? t('Microphone is ready. Hold the button and speak.')
          : t('Microphone permission is needed. Allow it in Settings, or enter the transaction manually.'));
        return;
      }
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      recordStartedAt.current = Date.now();
      recordingActive.current = true;
      setRecording(true);
      recordingTimer.current = setTimeout(() => { void stopRecording(true); }, VOICE_LIMIT_MS);
      if (!recordPressHeld.current) void stopRecording();
    } catch {
      setVoiceError(t('Could not start the microphone. Please enter the transaction manually.'));
      setRecording(false);
    }
  }, [disabled, recorder, recording, stopRecording, voiceBusy]);

  const onPressIn = useCallback(() => {
    recordPressHeld.current = true;
    void startRecording();
  }, [startRecording]);
  const onPressOut = useCallback(() => {
    recordPressHeld.current = false;
    if (recordingActive.current) void stopRecording();
  }, [stopRecording]);

  useEffect(() => () => {
    if (recordingTimer.current) clearTimeout(recordingTimer.current);
    if (recordingActive.current) void recorder.stop();
  }, [recorder]);

  return {
    recording,
    recorderState,
    voiceBusy,
    voiceError,
    setVoiceError,
    extraction,
    setExtraction,
    onPressIn,
    onPressOut,
  };
}
