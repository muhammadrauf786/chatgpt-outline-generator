// Messages to suppress from backend logging (too noisy)
const SUPPRESSED_MESSAGES = [
  "queue is empty",
  "auto-connect: queue",
  "polling backend",
  "cooldown",
  "wait ",
  "getting job from queue"
];

function isSuppressed(msg) {
  const lower = (msg || "").toLowerCase();
  return SUPPRESSED_MESSAGES.some(s => lower.includes(s));
}

function sendLogToBackend(level, msg, data = null) {
  if (isSuppressed(msg)) return; // Skip noisy messages
  try {
    fetch("http://localhost:5004/api/ext-log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level: level, message: msg, data: data || {} })
    }).catch(() => {});
  } catch (e) {}
}

const Logger = {
  info: (msg, data = {}) => {
    if (!isSuppressed(msg)) console.log(`[AI-SEO-EXT] [INFO] ${msg}`, data);
    sendLogToBackend("info", msg, data);
  },
  warn: (msg, data = {}) => {
    console.warn(`[AI-SEO-EXT] [WARN] ${msg}`, data);
    sendLogToBackend("warn", msg, data);
  },
  error: (msg, err = null) => {
    console.error(`[AI-SEO-EXT] [ERROR] ${msg}`, err);
    let errData = err ? (err.message || String(err)) : {};
    sendLogToBackend("error", msg, errData);
  }
};
// Export for modules or attach to window for content scripts
if (typeof window !== 'undefined') window.Logger = Logger;

