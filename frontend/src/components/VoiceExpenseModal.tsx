"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Mic, AlertTriangle, Radio } from "lucide-react";
import { Modal } from "./Modal";
import type { ResolvedVoiceExpense, VoiceCandidate } from "@/lib/api";
import { parseVoiceExpense } from "@/lib/api";

interface Props {
  open: boolean;
  onClose: () => void;
  currentUserId: string;
  currentUserName: string;
  isGroup: boolean;
  groupId?: string;
  groupName?: string;
  candidates: VoiceCandidate[];
  onParsed: (expense: ResolvedVoiceExpense) => void;
  onError: (errorMessage: string) => void;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(",")[1] || "";
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function VoiceExpenseModal({
  open,
  onClose,
  currentUserId,
  currentUserName,
  isGroup,
  groupId,
  groupName,
  candidates,
  onParsed,
  onError,
}: Props) {
  const [isSupported, setIsSupported] = useState<boolean | null>(null);
  const [language, setLanguage] = useState<"en-IN" | "hi-IN">("en-IN");
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [hasRecordedAudio, setHasRecordedAudio] = useState(false);
  const [isNativeBlocked, setIsNativeBlocked] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [capturedBytes, setCapturedBytes] = useState(0);
  const [errorMsg, setErrorMsg] = useState("");
  const isListeningRef = useRef(false);
  const isNativeBlockedRef = useRef(false);
  const abortingRef = useRef(false);

  const recognitionRef = useRef<any>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordedBlobRef = useRef<Blob | null>(null);

  // Web Audio API refs for live voice waveform analysis & dynamic beacon reactivity
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const beaconBtnRef = useRef<HTMLButtonElement | null>(null);
  const iconWrapperRef = useRef<HTMLSpanElement | null>(null);
  const waveRingRef = useRef<HTMLSpanElement | null>(null);
  const waveRing2Ref = useRef<HTMLSpanElement | null>(null);
  const barsRef = useRef<(HTMLSpanElement | null)[]>([]);

  // Check browser support for SpeechRecognition or MediaRecorder on mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      const hasSpeechRecognition = Boolean(
        (window as any).SpeechRecognition ||
          (window as any).webkitSpeechRecognition,
      );
      const hasMediaDevices = Boolean(
        typeof navigator?.mediaDevices?.getUserMedia === "function" &&
          typeof MediaRecorder !== "undefined",
      );
      console.log("[VoiceModal] Hardware / Browser capability check:", {
        hasSpeechRecognition,
        hasMediaDevices,
        userAgent: navigator.userAgent,
      });
      setIsSupported(hasSpeechRecognition || hasMediaDevices);
    }
  }, []);

  const stopAudioCapture = useCallback(() => {
    console.log("[VoiceModal] stopAudioCapture() invoked");
    abortingRef.current = true;
    isListeningRef.current = false;
    setIsListening(false);

    // Stop waveform animation frame
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    // Close AudioContext
    if (audioContextRef.current) {
      try {
        audioContextRef.current.close();
      } catch (e) {
        console.warn("[AudioContext] Error closing audio context:", e);
      }
      audioContextRef.current = null;
    }
    analyserRef.current = null;

    // Reset visualizer DOM styles
    if (beaconBtnRef.current) {
      beaconBtnRef.current.style.transform = "";
      beaconBtnRef.current.style.boxShadow = "";
      beaconBtnRef.current.style.backgroundColor = "";
      beaconBtnRef.current.style.borderColor = "";
    }
    if (iconWrapperRef.current) {
      iconWrapperRef.current.style.transform = "";
      iconWrapperRef.current.style.opacity = "";
    }
    if (waveRingRef.current) {
      waveRingRef.current.style.transform = "";
      waveRingRef.current.style.opacity = "";
    }
    if (waveRing2Ref.current) {
      waveRing2Ref.current.style.transform = "";
      waveRing2Ref.current.style.opacity = "";
    }
    barsRef.current.forEach((bar) => {
      if (bar) {
        bar.style.height = "3px";
        bar.style.opacity = "0.2";
      }
    });

    // Stop SpeechRecognition
    if (recognitionRef.current) {
      try {
        console.log("[SpeechRecognition] Aborting recognition instance");
        recognitionRef.current.abort();
      } catch (e) {
        console.warn("[SpeechRecognition] Abort notice:", e);
      }
      recognitionRef.current = null;
    }

    // Stop MediaRecorder safely
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      try {
        console.log("[MediaRecorder] Stopping active recorder...");
        mediaRecorderRef.current.stop();
      } catch (e) {
        console.warn("[MediaRecorder] Stop notice:", e);
      }
    }

    // Stop all media tracks safely
    if (mediaStreamRef.current) {
      try {
        console.log("[MediaStream] Stopping audio tracks");
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      } catch (e) {
        console.warn("[MediaStream] Track stop notice:", e);
      }
      mediaStreamRef.current = null;
    }

    setInterimTranscript("");
  }, []);

  // Reset state when modal opens or closes
  useEffect(() => {
    if (open) {
      console.log("[VoiceModal] Opened modal. Resetting state.");
      setTranscript("");
      setInterimTranscript("");
      setErrorMsg("");
      setHasRecordedAudio(false);
      setIsNativeBlocked(false);
      isNativeBlockedRef.current = false;
      recordedBlobRef.current = null;
      audioChunksRef.current = [];
      setCapturedBytes(0);
    }
    return () => {
      stopAudioCapture();
    };
  }, [open, stopAudioCapture]);

  const startAudioCapture = async (langOverride?: "en-IN" | "hi-IN") => {
    console.log("[VoiceModal] startAudioCapture called. Target language:", langOverride || language);
    setErrorMsg("");
    stopAudioCapture();

    abortingRef.current = false;
    setIsNativeBlocked(false);
    isNativeBlockedRef.current = false;
    isListeningRef.current = true;
    setIsListening(true);

    // 1. Request microphone stream
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const audioTracks = stream.getAudioTracks();
      console.log("[VoiceModal] Microphone access granted. Active audio tracks:", audioTracks.map((t) => ({
        label: t.label,
        enabled: t.enabled,
        readyState: t.readyState,
        muted: t.muted,
      })));
    } catch (err: any) {
      console.error("[VoiceModal] Microphone permission / device error:", err);
      if (
        err?.name === "NotAllowedError" ||
        err?.name === "PermissionDeniedError"
      ) {
        setErrorMsg(
          "Microphone permission was denied. Please allow microphone access in your browser settings.",
        );
      } else {
        setErrorMsg(
          "Unable to access microphone device. Please check your system audio settings.",
        );
      }
      isListeningRef.current = false;
      setIsListening(false);
      return;
    }

    // 2. Start Web Audio API Analyser for dynamic voice waveform reactivity & blinking
    try {
      const AudioCtxClass =
        window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtxClass) {
        const audioCtx = new AudioCtxClass();
        audioContextRef.current = audioCtx;
        if (audioCtx.state === "suspended") {
          console.log("[AudioContext] Resuming suspended context...");
          await audioCtx.resume();
        }
        console.log("[AudioContext] Initialized successfully. Sample rate:", audioCtx.sampleRate, "State:", audioCtx.state);

        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64; // 32 frequency bins, fast and responsive
        analyser.smoothingTimeConstant = 0.25; // crisp dynamic blinking to voice transients
        source.connect(analyser);
        analyserRef.current = analyser;

        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        const updateVisuals = () => {
          if (!analyserRef.current || !isListeningRef.current) return;
          analyserRef.current.getByteFrequencyData(dataArray);

          // Calculate voice amplitude (voice fundamentals & formants are primarily in lower/mid bins 1-16)
          let sum = 0;
          let count = 0;
          const maxBin = Math.min(dataArray.length, 16);
          for (let i = 1; i < maxBin; i++) {
            sum += dataArray[i];
            count++;
          }
          const avg = count > 0 ? sum / count : 0;
          // Normalization: silence/ambient is ~0-12, speech is ~30-100+
          const normalized = Math.max(0, Math.min(1, (avg - 12) / 65));
          const isSpeaking = normalized > 0.12;

          // Dynamically scale, glow, and blink the center mic button (strictly bounded to not overlap headers)
          if (beaconBtnRef.current) {
            const scale = 1 + normalized * 0.08; // subtle tactical punch (max 1.08x)
            const glowSpread = 4 + normalized * 10; // max 14px glow
            const glowAlpha = 0.3 + normalized * 0.5;
            const bgAlpha = 0.12 + normalized * 0.4;

            beaconBtnRef.current.style.transform = `scale(${scale.toFixed(3)})`;
            beaconBtnRef.current.style.boxShadow = `0 0 ${glowSpread.toFixed(1)}px rgb(var(--tac-accent) / ${glowAlpha.toFixed(2)})`;
            beaconBtnRef.current.style.backgroundColor = `rgb(var(--tac-accent) / ${bgAlpha.toFixed(2)})`;
            beaconBtnRef.current.style.borderColor = isSpeaking
              ? "rgb(var(--tac-accent))"
              : "rgb(var(--tac-accent) / 0.5)";
          }

          // Blinking icon scaling
          if (iconWrapperRef.current) {
            const iconScale = 1 + normalized * 0.1;
            iconWrapperRef.current.style.transform = `scale(${iconScale.toFixed(3)})`;
            iconWrapperRef.current.style.opacity = `${(0.75 + normalized * 0.25).toFixed(2)}`;
          }

          // Dynamic radar rings (strictly bounded within the 96px container)
          if (waveRingRef.current) {
            const ringScale = 1 + normalized * 0.12;
            const ringOpacity = 0.15 + normalized * 0.45;
            waveRingRef.current.style.transform = `scale(${ringScale.toFixed(3)})`;
            waveRingRef.current.style.opacity = `${ringOpacity.toFixed(2)}`;
          }

          if (waveRing2Ref.current) {
            const ring2Scale = 1 + normalized * 0.1;
            const ring2Opacity = normalized * 0.35;
            waveRing2Ref.current.style.transform = `scale(${ring2Scale.toFixed(3)})`;
            waveRing2Ref.current.style.opacity = `${ring2Opacity.toFixed(2)}`;
          }

          // 7-bar tactical frequency spectrum visualizer
          const binIndices = [1, 2, 4, 6, 8, 11, 15];
          barsRef.current.forEach((bar, idx) => {
            if (bar) {
              const bin = binIndices[idx] || idx;
              const val = dataArray[bin] || 0;
              const height = Math.max(3, Math.min(18, Math.round((val / 255) * 18)));
              const barOpacity = Math.max(0.25, Math.min(1, val / 200));
              bar.style.height = `${height}px`;
              bar.style.opacity = `${barOpacity.toFixed(2)}`;
            }
          });

          animFrameRef.current = requestAnimationFrame(updateVisuals);
        };

        animFrameRef.current = requestAnimationFrame(updateVisuals);
      }
    } catch (audioErr) {
      console.warn("[AudioContext] Analyser init notice:", audioErr);
    }

    // 3. Start local MediaRecorder as a reliable fallback
    try {
      const mimeType =
        typeof MediaRecorder !== "undefined" &&
        MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : typeof MediaRecorder !== "undefined" &&
              MediaRecorder.isTypeSupported("audio/webm")
            ? "audio/webm"
            : typeof MediaRecorder !== "undefined" &&
                MediaRecorder.isTypeSupported("audio/mp4")
              ? "audio/mp4"
              : "";

      console.log("[MediaRecorder] Selected container mimeType:", mimeType || "browser-default");
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      audioChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
          const totalBytes = audioChunksRef.current.reduce((acc, c) => acc + c.size, 0);
          console.log(`[MediaRecorder] dataavailable chunk #${audioChunksRef.current.length}: size=${e.data.size} bytes, totalBytes=${totalBytes}`);
          setCapturedBytes(totalBytes);
          setHasRecordedAudio(true);
        }
      };

      recorder.onstop = () => {
        const totalBytes = audioChunksRef.current.reduce((acc, c) => acc + c.size, 0);
        console.log(`[MediaRecorder] onstop event fired. Total chunks: ${audioChunksRef.current.length}, total bytes: ${totalBytes}`);
        setCapturedBytes(totalBytes);
        if (audioChunksRef.current.length > 0) {
          const finalBlob = new Blob(audioChunksRef.current, {
            type: recorder.mimeType || "audio/webm",
          });
          recordedBlobRef.current = finalBlob;
          console.log(`[MediaRecorder] Final blob assembled: size=${finalBlob.size} bytes, type=${finalBlob.type}`);
          setHasRecordedAudio(true);
        }
      };

      recorder.onerror = (recErr: any) => {
        console.error("[MediaRecorder] Recorder error event:", recErr);
      };

      recorder.start(500);
      console.log("[MediaRecorder] Started recording with timeslice 500ms. State:", recorder.state);
      mediaRecorderRef.current = recorder;
    } catch (recErr) {
      console.warn("[MediaRecorder] Initialization notice:", recErr);
    }

    // 4. Pure Browser-Native SpeechRecognition for real-time live on-the-fly dictation
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (SpeechRecognition) {
      try {
        const recognition = new SpeechRecognition();
        recognition.lang = langOverride || language;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        console.log("[SpeechRecognition] Initializing instance with lang:", recognition.lang, "continuous:", recognition.continuous);

        recognition.onstart = () => {
          console.log("[SpeechRecognition] onstart fired - native recognition active");
          setIsListening(true);
        };

        recognition.onresult = (event: any) => {
          let accumulatedFinal = "";
          let currentInterim = "";

          for (let i = 0; i < event.results.length; ++i) {
            const item = event.results[i];
            if (item.isFinal) {
              accumulatedFinal += item[0].transcript + " ";
            } else {
              currentInterim += item[0].transcript;
            }
          }

          console.log(`[SpeechRecognition] onresult - final: "${accumulatedFinal.trim()}", interim: "${currentInterim}"`);

          if (accumulatedFinal) {
            setTranscript(accumulatedFinal.trim());
          }
          setInterimTranscript(currentInterim);
        };

        recognition.onerror = (event: any) => {
          console.warn(`[SpeechRecognition] onerror event: "${event.error}"`, event);

          // Fatal errors where speech service cannot connect (e.g. Brave blocking Google speech endpoint)
          if (
            event.error === "network" ||
            event.error === "service-not-allowed"
          ) {
            console.warn(
              `[SpeechRecognition] Native speech service blocked by browser (${event.error}). Recorded audio buffer will be submitted directly.`,
            );
            setIsNativeBlocked(true);
            isNativeBlockedRef.current = true;
          } else if (event.error === "not-allowed") {
            setErrorMsg("Microphone access denied for speech recognition.");
          }
        };

        recognition.onend = () => {
          console.log(`[SpeechRecognition] onend fired. isListeningRef=${isListeningRef.current}, aborting=${abortingRef.current}, nativeBlocked=${isNativeBlockedRef.current}`);
          if (
            isListeningRef.current &&
            !abortingRef.current &&
            !isNativeBlockedRef.current &&
            recognitionRef.current
          ) {
            console.log("[SpeechRecognition] Continuous listening auto-restart...");
            try {
              recognition.start();
            } catch (restartErr) {
              console.warn("[SpeechRecognition] Restart attempt notice:", restartErr);
            }
          }
        };

        recognitionRef.current = recognition;
        recognition.start();
        console.log("[SpeechRecognition] start() executed successfully");
      } catch (err) {
        console.warn("[SpeechRecognition] start() threw exception:", err);
        setIsNativeBlocked(true);
        isNativeBlockedRef.current = true;
      }
    } else {
      console.log("[SpeechRecognition] Not supported by this browser.");
      setIsNativeBlocked(true);
      isNativeBlockedRef.current = true;
    }
  };

  const handleToggleListening = async () => {
    console.log("[VoiceModal] handleToggleListening clicked. Current isListening:", isListening);
    if (isListening) {
      await stopAndGetAudioBlob();
    } else {
      startAudioCapture();
    }
  };

  const handleLanguageChange = (newLang: "en-IN" | "hi-IN") => {
    console.log("[VoiceModal] Language changed to:", newLang);
    setLanguage(newLang);
    if (isListening) {
      startAudioCapture(newLang);
    }
  };

  // Gracefully stops recording, flushes all audio chunks, and returns the assembled final Blob
  const stopAndGetAudioBlob = async (): Promise<Blob | null> => {
    console.log("[VoiceModal] stopAndGetAudioBlob invoked...");
    abortingRef.current = true;
    isListeningRef.current = false;
    setIsListening(false);

    // Stop visuals
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (audioContextRef.current) {
      try {
        audioContextRef.current.close();
      } catch {}
      audioContextRef.current = null;
    }
    analyserRef.current = null;

    // Stop speech recognition
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {}
      recognitionRef.current = null;
    }

    // Flush and stop MediaRecorder
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      console.log("[MediaRecorder] Requesting final data flush and waiting for stop event...");
      try {
        if (typeof recorder.requestData === "function") {
          recorder.requestData();
        }
      } catch (reqErr) {
        console.warn("[MediaRecorder] requestData notice:", reqErr);
      }

      await new Promise<void>((resolve) => {
        const onStopDone = () => {
          console.log("[MediaRecorder] Stop event resolved in stopAndGetAudioBlob");
          resolve();
        };
        recorder.addEventListener("stop", onStopDone, { once: true });
        try {
          recorder.stop();
        } catch (stopErr) {
          console.warn("[MediaRecorder] recorder.stop() notice:", stopErr);
          resolve();
        }
        // Safety timeout so we never hang if browser drops onstop
        setTimeout(() => resolve(), 300);
      });
    }

    // Stop media stream tracks now that recorder is fully stopped
    if (mediaStreamRef.current) {
      try {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      } catch {}
      mediaStreamRef.current = null;
    }

    let blob = recordedBlobRef.current;
    if (!blob && audioChunksRef.current.length > 0) {
      blob = new Blob(audioChunksRef.current, {
        type: recorder?.mimeType || "audio/webm",
      });
      recordedBlobRef.current = blob;
    }

    console.log("[VoiceModal] stopAndGetAudioBlob completed. Final blob:", blob ? `size=${blob.size} bytes, type=${blob.type}` : "null");

    return blob;
  };

  const handleProcess = async () => {
    console.log("[VoiceModal] [ SUBMIT ] clicked! Starting process pipeline...");
    setIsProcessing(true);
    setErrorMsg("");

    const finalBlob = await stopAndGetAudioBlob();
    const fullText = `${transcript} ${interimTranscript}`.trim();
    console.log("[VoiceModal] Captured text transcript:", fullText ? `"${fullText}"` : "(none)");

    let audioPayload:
      | { audioBase64: string; audioMimeType: string }
      | undefined;

    if (finalBlob && finalBlob.size > 0) {
      try {
        console.log(`[VoiceModal] Encoding audio blob (${finalBlob.size} bytes) to Base64...`);
        const b64 = await blobToBase64(finalBlob);
        console.log(`[VoiceModal] Base64 encoding complete: length=${b64.length} chars (~${Math.round(b64.length * 0.75)} bytes)`);
        audioPayload = {
          audioBase64: b64,
          audioMimeType: finalBlob.type || "audio/webm",
        };
      } catch (b64Err) {
        console.error("[VoiceModal] Failed to encode audio blob to Base64:", b64Err);
      }
    } else {
      console.log("[VoiceModal] No audio blob captured or blob size is 0");
    }

    if (!fullText && (!audioPayload || !audioPayload.audioBase64)) {
      console.warn("[VoiceModal] Validation failure: neither text nor audio was captured");
      setErrorMsg("Please speak your expense details first.");
      setIsProcessing(false);
      return;
    }

    try {
      console.log("[VoiceModal] Sending parseVoiceExpense request to backend API...", {
        hasText: Boolean(fullText),
        textLength: fullText.length,
        hasAudio: Boolean(audioPayload?.audioBase64),
        audioBytesBase64: audioPayload?.audioBase64?.length,
        audioMimeType: audioPayload?.audioMimeType,
        language,
        context: {
          currentUserId,
          currentUserName,
          isGroup,
          groupId,
          groupName,
          candidatesCount: candidates.length,
        },
      });

      const res = await parseVoiceExpense({
        text: fullText || undefined,
        audioBase64: audioPayload?.audioBase64,
        audioMimeType: audioPayload?.audioMimeType,
        language,
        context: {
          currentUserId,
          currentUserName,
          isGroup,
          groupId,
          groupName,
          candidates,
        },
      });

      console.log("[VoiceModal] parseVoiceExpense API response received:", res);

      if (res.isResolved && res.expense) {
        console.log("[VoiceModal] Success! Expense successfully resolved:", res.expense);
        onParsed(res.expense);
      } else {
        console.error("[VoiceModal] Unresolved voice expense:", res.error);
        onError(
          res.error ||
            "[ VOICE PARSE FAILED ]: UNABLE TO RESOLVE DETAILS. PLEASE ENTER MANUALLY.",
        );
      }
    } catch (err: any) {
      console.error("[VoiceModal] Network / API Exception:", err);
      onError(
        err instanceof Error
          ? `[ VOICE PARSE FAILED ]: ${err.message}`
          : "[ VOICE PARSE FAILED ]: UNABLE TO RESOLVE DETAILS. PLEASE ENTER MANUALLY.",
      );
    } finally {
      setIsProcessing(false);
    }
  };

  if (!open) return null;

  // Unsupported Browser Screen (when neither SpeechRecognition nor MediaRecorder/getUserMedia is supported)
  if (isSupported === false) {
    return (
      <Modal title="[ VOICE EXPENSE ]" onClose={onClose}>
        <div className="card-tactical border-amber-500/50 bg-amber-950/20 p-4 sm:p-5 space-y-3 font-mono">
          <div className="flex items-center gap-2 text-amber-400">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span className="text-xs uppercase font-bold tracking-wider">
              [ BROWSER NOT SUPPORTED ]
            </span>
          </div>
          <p className="text-xs text-tac-muted leading-relaxed">
            Voice recording is not supported on this browser.
          </p>
          <p className="text-[11px] text-tac-dim">
            Please access Split using Google Chrome, Microsoft Edge, or Apple Safari for voice input, or enter details manually.
          </p>
          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="btn-tactical-ghost text-[11px] px-3 py-1 font-bold"
            >
              [ CLOSE ]
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  const hasCapturedInput = Boolean(
    transcript.trim() || interimTranscript.trim() || hasRecordedAudio,
  );

  return (
    <Modal
      title="[ VOICE EXPENSE ]"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-2 w-full min-w-0">
          <button
            type="button"
            disabled={isProcessing}
            onClick={onClose}
            className="btn-tactical-ghost text-[10px] sm:text-[11px] py-1.5 px-2.5 sm:px-3 font-bold shrink-0"
          >
            [ CANCEL ]
          </button>
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
            {hasCapturedInput && !isProcessing && (
              <button
                type="button"
                onClick={() => {
                  console.log("[VoiceModal] [ RE-RECORD ] clicked. Resetting buffers...");
                  stopAudioCapture();
                  setTranscript("");
                  setInterimTranscript("");
                  setHasRecordedAudio(false);
                  setIsNativeBlocked(false);
                  isNativeBlockedRef.current = false;
                  audioChunksRef.current = [];
                  recordedBlobRef.current = null;
                  setCapturedBytes(0);
                  startAudioCapture();
                }}
                className="btn-tactical-ghost text-[10px] sm:text-[11px] py-1.5 px-2 sm:px-2.5 font-bold shrink-0"
              >
                [ RE-RECORD ]
              </button>
            )}
            <button
              type="button"
              disabled={!hasCapturedInput || isProcessing}
              onClick={handleProcess}
              className="btn-tactical-primary text-[10px] sm:text-[11px] py-1.5 px-2.5 sm:px-3 font-bold flex items-center gap-1.5 shrink-0"
            >
              {isProcessing ? (
                <>
                  <div className="w-2.5 h-2.5 border-2 border-tac-accent border-t-transparent rounded-full animate-spin shrink-0" />
                  <span>[ PROCESSING... ]</span>
                </>
              ) : (
                <span>[ SUBMIT ]</span>
              )}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 font-mono">
        {/* Status header & Language switch */}
        <div className="flex items-center justify-between text-xs border-b border-tac-border pb-3">
          <div className="flex items-center gap-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isListening
                  ? "bg-red-500 animate-pulse shadow-[0_0_8px_rgba(239,68,68,0.8)]"
                  : "bg-tac-dim"
              }`}
            />
            <span className="text-[11px] font-bold text-tac-primary uppercase tracking-wider">
              {isListening ? "LISTENING..." : "STANDBY"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[10px] text-tac-muted uppercase tracking-wider">
              LANG:
            </span>
            <div className="flex border border-tac-border rounded overflow-hidden">
              <button
                type="button"
                onClick={() => handleLanguageChange("en-IN")}
                className={`px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider transition-colors ${
                  language === "en-IN"
                    ? "bg-tac-accent text-black font-bold"
                    : "bg-tac-surface text-tac-muted hover:text-tac-primary"
                }`}
              >
                EN-IN
              </button>
              <button
                type="button"
                onClick={() => handleLanguageChange("hi-IN")}
                className={`px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider transition-colors border-l border-tac-border ${
                  language === "hi-IN"
                    ? "bg-tac-accent text-black font-bold"
                    : "bg-tac-surface text-tac-muted hover:text-tac-primary"
                }`}
              >
                HI-IN
              </button>
            </div>
          </div>
        </div>

        {/* Pulsing Radar Audio Beacon with strictly bounded radius */}
        <div className="flex flex-col items-center justify-center py-2 sm:py-3 relative">
          <div className="relative flex items-center justify-center w-32 h-32 my-1">
            {isListening && (
              <>
                <span
                  ref={waveRing2Ref}
                  className="absolute inline-flex h-32 w-32 rounded-full bg-tac-accent/15 pointer-events-none transition-transform duration-75"
                />
                <span
                  ref={waveRingRef}
                  className="absolute inline-flex h-28 w-28 rounded-full bg-tac-primary/25 pointer-events-none transition-transform duration-75"
                />
              </>
            )}
            <button
              ref={beaconBtnRef}
              type="button"
              onClick={handleToggleListening}
              className={`relative z-10 w-24 h-24 rounded-full border-2 flex items-center justify-center transition-all duration-75 ${
                isListening
                  ? "border-tac-accent bg-tac-accent/20 text-tac-accent shadow-[0_0_15px_rgb(var(--tac-accent)/0.5)]"
                  : "border-tac-border bg-tac-surface text-tac-muted hover:border-tac-primary hover:text-tac-primary"
              }`}
              title={isListening ? "Tap to pause listening" : "Tap to speak"}
            >
              <span
                ref={iconWrapperRef}
                className="flex items-center justify-center pointer-events-none transition-transform duration-75"
              >
                {isListening ? (
                  <Radio className="w-7 h-7 text-tac-accent" />
                ) : (
                  <Mic className="w-7 h-7" />
                )}
              </span>
            </button>
          </div>

          {/* Tactical Audio Visualizer Waveform Bars */}
          <div className="flex items-center justify-center gap-1.5 mt-1.5 h-4">
            {[...Array(7)].map((_, i) => (
              <span
                key={i}
                ref={(el) => {
                  barsRef.current[i] = el;
                }}
                className="w-1 bg-tac-accent rounded-full transition-all duration-75"
                style={{ height: "3px", opacity: isListening ? 0.4 : 0.2 }}
              />
            ))}
          </div>

          <p className="text-[11px] sm:text-xs uppercase font-mono tracking-widest text-tac-primary font-bold mt-1.5">
            {isListening
              ? "LISTENING... SPEAK EXPENSE DETAILS"
              : hasCapturedInput
                ? "TAP MIC TO RESUME SPEAKING"
                : "TAP MIC TO BEGIN SPEAKING"}
          </p>
        </div>

        {/* Transcript Box */}
        <div className="card-tactical bg-tac-bg/80 border-tac-border p-3 sm:p-4 min-h-[90px] font-mono flex flex-col justify-between">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] text-tac-accent font-bold uppercase tracking-wider">
              {transcript || interimTranscript ? "TRANSCRIPT CAPTURED" : ""}
            </span>
            {isListening && (
              <span className="flex items-center gap-1.5 text-[10px] text-tac-accent font-bold">
                <span className="w-2 h-2 rounded-full bg-tac-accent animate-ping" />
                LIVE
              </span>
            )}
          </div>

          {isListening ? (
            transcript || interimTranscript ? (
              <p className="text-xs sm:text-sm text-tac-primary font-bold break-words leading-relaxed">
                {transcript}{" "}
                <span className="text-tac-muted italic font-normal">
                  {interimTranscript}
                </span>
              </p>
            ) : isNativeBlocked ? (
              <div className="py-2 flex flex-col items-center justify-center text-center space-y-1.5">
                <div className="flex items-center gap-1.5 text-amber-400 font-bold text-xs uppercase tracking-wider">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>[ BROWSER BLOCKS NATIVE SPEECH ]</span>
                </div>
                <p className="text-[11px] text-tac-muted max-w-sm leading-relaxed">
                  Brave strips Google speech keys. Recording audio directly — tap <strong className="text-tac-accent">[ SUBMIT ]</strong> when done speaking.
                </p>
                <p className="text-[10px] text-tac-dim">
                  (Open Split in Chrome or Edge for instant live dictation.)
                </p>
              </div>
            ) : (
              <div className="py-2 flex flex-col items-center justify-center text-center space-y-1">
                <div className="flex items-center gap-2 text-tac-accent">
                  <span className="w-2 h-2 rounded-full bg-tac-accent animate-ping" />
                  <span className="text-xs font-bold tracking-wider uppercase">
                    LISTENING FOR SPEECH...
                  </span>
                </div>
                <p className="text-[10px] text-tac-muted">
                  Listening for microphone input • Speak expense details
                </p>
              </div>
            )
          ) : transcript ? (
            <p className="text-xs sm:text-sm text-tac-primary font-bold break-words leading-relaxed">
              {transcript}
            </p>
          ) : hasRecordedAudio ? (
            <div className="py-2 flex flex-col items-center justify-center text-center space-y-1.5">
              <div className="flex items-center gap-2 text-tac-accent font-bold text-xs tracking-wider">
                <span className="w-2 h-2 rounded-full bg-tac-accent" />
                <span>
                  [ AUDIO RECORDED // READY TO SUBMIT ]
                </span>
              </div>
              <p className="text-[11px] text-tac-primary font-mono">
                Voice audio captured successfully.
              </p>
              <p className="text-[10px] text-tac-muted">
                Tap <strong className="text-tac-accent">[ SUBMIT ]</strong> below to parse your expense details.
              </p>
            </div>
          ) : (
            <p className="text-xs text-tac-dim italic py-2 text-center">
              TAP MIC TO BEGIN SPEAKING
            </p>
          )}
        </div>

        {/* Local validation / error notice */}
        {errorMsg && (
          <div className="alert-tactical-error text-xs flex items-center justify-between">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg("")}
              className="btn-tactical-ghost text-[10px] py-0 px-1.5 font-bold"
            >
              [ DISMISS ]
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
