(() => {
  const mic = $("mic"),
    status = $("voiceStatus"),
    field = $("msg");
  const label = mic.innerHTML;
  let recorder,
    timer,
    discard = false;
  function release() {
    clearTimeout(timer);
    recorder?.stream.getTracks().forEach((track) => track.stop());
    recorder = null;
    mic.innerHTML = label;
    mic.disabled = false;
    mic.setAttribute("aria-pressed", "false");
    mic.setAttribute("aria-label", "Record voice message");
  }
  function finish(cancel = false) {
    if (recorder?.state !== "recording") return;
    discard = cancel;
    mic.disabled = true;
    recorder.stop();
    recorder.stream.getTracks().forEach((track) => track.stop());
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") finish(true);
  });
  window.addEventListener("pagehide", () => finish(true));
  // Decode the browser's native format, then resample mono PCM for the speech model.
  async function wav(blob) {
    const ctx = new OfflineAudioContext(1, 1, 16000);
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    const samples = buffer.getChannelData(0).subarray(0, 320000);
    const bytes = new ArrayBuffer(44 + samples.length * 2),
      v = new DataView(bytes);
    function write(offset, str) {
      for (let i = 0; i < str.length; i++)
        v.setUint8(offset + i, str.charCodeAt(i));
    }
    write(0, "RIFF");
    v.setUint32(4, bytes.byteLength - 8, true);
    write(8, "WAVEfmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true);
    v.setUint32(28, 32000, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    write(36, "data");
    v.setUint32(40, bytes.byteLength - 44, true);
    let peak = 0;
    samples.forEach((x, i) => {
      peak = Math.max(peak, Math.abs(x));
      v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true);
    });
    if (peak < 0.005)
      throw Error("No sound detected. Check the selected microphone.");
    return bytes;
  }
  async function upload(blob) {
    mic.disabled = true;
    mic.setAttribute("aria-pressed", "true");
    status.textContent = "Transcribing…";
    try {
      const audio = await wav(blob);
      const response = await fetch("/api/transcribe", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "audio/wav",
        },
        body: audio,
        signal: AbortSignal.timeout(22000),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      field.value = [field.value.trim(), result.text].filter(Boolean).join(" ");
      field.focus();
      status.textContent = "Review the transcript, then tap send.";
    } catch (e) {
      status.textContent =
        e.name === "Error"
          ? e.message
          : "Could not read audio. Try again or use keyboard dictation.";
      if (e.name !== "Error" || e.message.includes("unavailable")) {
        const retry = el(status, "button", "Retry transcription");
        retry.onclick = () => upload(blob);
        el(status, "button", "Discard").onclick = () =>
          status.replaceChildren();
        setTimeout(() => {
          if (retry.isConnected) status.replaceChildren();
        }, 60000);
      }
    } finally {
      release();
    }
  }
  mic.onclick = async () => {
    if (recorder) return finish();
    if (
      !window.isSecureContext ||
      !navigator.mediaDevices?.getUserMedia ||
      !window.MediaRecorder ||
      !window.OfflineAudioContext
    ) {
      status.textContent =
        "Use a recent browser over HTTPS or try keyboard dictation.";
      return;
    }
    if (!token || busy) {
      status.textContent = "Wait for Genie to finish, then try again.";
      return;
    }
    if (!sessionStorage.voiceConsent) {
      if (
        !confirm(
          "Record up to 20 seconds and send audio to Google Gemini for transcription? You can edit the text before sending.",
        )
      )
        return;
      sessionStorage.voiceConsent = "1";
    }
    mic.disabled = true;
    status.textContent = "Allow microphone access in your browser…";
    window.speechSynthesis?.cancel();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true },
      });
      recorder = new MediaRecorder(stream);
      discard = false;
      const parts = [];
      recorder.ondataavailable = (e) => parts.push(e.data);
      recorder.onerror = () => {
        discard = true;
        status.textContent = "Recording interrupted. Please try again.";
        release();
      };
      recorder.onstop = () => {
        if (discard) {
          release();
          status.textContent = "Recording cancelled.";
          return;
        }
        upload(new Blob(parts, { type: parts[0]?.type }));
      };
      recorder.start();
      mic.disabled = false;
      mic.textContent = "■";
      mic.setAttribute("aria-pressed", "true");
      mic.setAttribute("aria-label", "Stop recording");
      status.textContent =
        "Listening… Tap ■ to stop · Esc to cancel · 20 sec max";
      timer = setTimeout(() => finish(), 20000);
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      release();
      status.textContent =
        {
          NotAllowedError:
            "Microphone blocked. Allow it in site settings, then retry.",
          NotFoundError: "No microphone found. Connect a microphone and retry.",
          NotReadableError:
            "Microphone busy. Close other recording apps and retry.",
        }[e.name] ||
        "Cannot record. Check microphone permissions and try again.";
    }
  };
})();
