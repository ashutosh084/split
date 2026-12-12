"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Camera, Image as ImageIcon, AlertTriangle, RefreshCw } from "lucide-react";
import { compressImage } from "@/lib/imageUtils";
import { Modal } from "./Modal";

interface Props {
  open: boolean;
  onClose: () => void;
  onImageCaptured: (imageBlob: Blob) => void;
}

export function BillCaptureModal({ open, onClose, onImageCaptured }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [hasCameraPermission, setHasCameraPermission] = useState<boolean | null>(null);
  const [cameraError, setCameraError] = useState<string>("");
  const [isInitializing, setIsInitializing] = useState<boolean>(true);
  const [isCompressing, setIsCompressing] = useState<boolean>(false);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsStreaming(false);
  }, []);

  const startCamera = useCallback(async () => {
    setIsInitializing(true);
    setCameraError("");
    stopCamera();

    // Check if mediaDevices API is supported (e.g. requires HTTPS or localhost)
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setIsInitializing(false);
      setHasCameraPermission(false);
      setCameraError(
        "Live camera preview requires HTTPS. You can still use [ NATIVE CAMERA ] or [ GALLERY ] below.",
      );
      return;
    }

    // Constraint candidates (from highest quality environment camera down to basic)
    const constraintCandidates: MediaStreamConstraints[] = [
      {
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      },
      {
        video: {
          facingMode: "environment",
        },
        audio: false,
      },
      {
        video: true,
        audio: false,
      },
    ];

    let stream: MediaStream | null = null;
    let lastErr: unknown = null;

    for (const constraints of constraintCandidates) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (stream) break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (!stream) {
      setIsInitializing(false);
      setHasCameraPermission(false);
      const errMsg =
        lastErr instanceof Error
          ? lastErr.name === "NotAllowedError" || lastErr.name === "PermissionDeniedError"
            ? "Camera permission was denied in browser settings."
            : lastErr.message
          : "Unable to access device camera hardware.";
      setCameraError(errMsg);
      return;
    }

    streamRef.current = stream;

    // Attach stream to video element
    if (videoRef.current) {
      const video = videoRef.current;
      video.srcObject = stream;
      try {
        await video.play();
        setIsStreaming(true);
      } catch (playErr) {
        console.warn("Autoplay promise error:", playErr);
      }
    }

    setHasCameraPermission(true);
    setIsInitializing(false);
  }, [stopCamera]);

  useEffect(() => {
    if (open) {
      startCamera();
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [open, startCamera, stopCamera]);

  const handleClose = () => {
    stopCamera();
    onClose();
  };

  const processSelectedFile = async (fileOrBlob: Blob) => {
    setIsCompressing(true);
    try {
      const compressed = await compressImage(fileOrBlob, 1920, 1080, 0.82);
      stopCamera();
      onImageCaptured(compressed);
    } catch {
      stopCamera();
      onImageCaptured(fileOrBlob);
    } finally {
      setIsCompressing(false);
    }
  };

  const handleCapturePhoto = async () => {
    const video = videoRef.current;
    if (!video || !isStreaming) {
      // If live stream isn't ready, fallback to native camera prompt
      nativeCameraInputRef.current?.click();
      return;
    }

    setIsCompressing(true);
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setIsCompressing(false);
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      async (blob) => {
        if (blob) {
          await processSelectedFile(blob);
        } else {
          setIsCompressing(false);
        }
      },
      "image/jpeg",
      0.9,
    );
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await processSelectedFile(file);
    }
    // reset input value so selecting the same file again triggers change
    e.target.value = "";
  };

  if (!open) return null;

  return (
    <Modal
      title="[ Scan Bill / Receipt ]"
      onClose={handleClose}
      footer={
        <div className="flex flex-col sm:flex-row gap-2">
          {/* Hidden file inputs for Native Camera and Gallery */}
          <input
            type="file"
            ref={nativeCameraInputRef}
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handleFileChange}
          />
          <input
            type="file"
            ref={galleryInputRef}
            accept="image/*"
            className="hidden"
            onChange={handleFileChange}
          />

          {/* Left Action: Gallery */}
          <button
            type="button"
            disabled={isCompressing}
            onClick={() => galleryInputRef.current?.click()}
            className="btn-tactical-ghost flex-1 text-xs flex items-center justify-center gap-1.5 py-2.5"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>[ GALLERY ]</span>
          </button>

          {/* Right Action: Live Capture or Native Camera */}
          {hasCameraPermission && isStreaming ? (
            <button
              type="button"
              disabled={isCompressing}
              onClick={handleCapturePhoto}
              className="btn-tactical-primary flex-1 text-xs flex items-center justify-center gap-1.5 py-2.5"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>[ CAPTURE PHOTO ]</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isCompressing}
              onClick={() => nativeCameraInputRef.current?.click()}
              className="btn-tactical-primary flex-1 text-xs flex items-center justify-center gap-1.5 py-2.5"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>[ NATIVE CAMERA ]</span>
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-3">
        {/* Viewfinder Frame */}
        <div className="relative aspect-[3/4] max-h-[55vh] w-full overflow-hidden border border-tac-border bg-black flex items-center justify-center">
          {/* Video element is permanently mounted to avoid race conditions */}
          <video
            ref={videoRef}
            playsInline
            autoPlay
            muted
            onLoadedMetadata={() => {
              videoRef.current?.play().catch(() => {});
              setIsStreaming(true);
            }}
            className={`h-full w-full object-cover ${
              hasCameraPermission && isStreaming ? "block" : "hidden"
            }`}
          />

          {/* HUD Overlay when Live Camera is streaming */}
          {hasCameraPermission && isStreaming && (
            <div className="pointer-events-none absolute inset-3 border border-tac-accent/30 flex flex-col justify-between p-2">
              <div className="flex justify-between text-[10px] text-tac-accent/80 font-mono">
                <span>+ CORNER_TL</span>
                <span>+ CORNER_TR</span>
              </div>
              <div className="text-center text-[10px] text-tac-accent/80 font-mono tracking-widest uppercase bg-black/60 px-2.5 py-1 self-center border border-tac-border">
                ALIGN RECEIPT INSIDE FRAME
              </div>
              <div className="flex justify-between text-[10px] text-tac-accent/80 font-mono">
                <span>+ CORNER_BL</span>
                <span>+ CORNER_BR</span>
              </div>
            </div>
          )}

          {/* Fallback Screen (Initializing, Error, or Insecure Context) */}
          {(!hasCameraPermission || !isStreaming) && (
            <div className="p-6 text-center space-y-4 font-mono w-full max-w-sm">
              {isInitializing ? (
                <>
                  <div className="spinner-tactical-sm mx-auto" />
                  <p className="text-xs text-tac-accent uppercase tracking-widest">
                    INITIALIZING OPTICAL SENSORS...
                  </p>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-7 h-7 text-amber-400 mx-auto" />
                  <div className="space-y-1">
                    <p className="text-xs text-tac-primary font-bold tracking-wider uppercase">
                      CAMERA PREVIEW UNAVAILABLE
                    </p>
                    <p className="text-[11px] text-tac-muted leading-relaxed">
                      {cameraError || "Direct live viewfinder could not be started."}
                    </p>
                  </div>

                  <div className="flex flex-col gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => nativeCameraInputRef.current?.click()}
                      className="btn-tactical-primary text-xs py-2 flex items-center justify-center gap-1.5"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>[ OPEN NATIVE CAMERA ]</span>
                    </button>
                    <button
                      type="button"
                      onClick={startCamera}
                      className="btn-tactical-ghost text-[10px] py-1.5 flex items-center justify-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>[ RETRY LIVE VIEW ]</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Image Compression / Processing Loader */}
          {isCompressing && (
            <div className="absolute inset-0 bg-black/85 flex flex-col items-center justify-center gap-2 z-20">
              <div className="spinner-tactical-sm" />
              <span className="text-[10px] font-mono text-tac-accent uppercase tracking-widest">
                OPTIMIZING IMAGE FOR SCAN...
              </span>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

