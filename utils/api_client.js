const ApiClient = {
  // Placeholder API URL to communicate with Python Backend
  BASE_URL: "http://localhost:5004/api",
  
  async fetchNextPrompt() {
    try {
      const res = await fetch(`${this.BASE_URL}/get-prompt`);
      if (!res.ok) throw new Error("No new prompt available");
      return await res.json();
    } catch (e) {
      Logger.error("Failed to fetch next prompt", e);
      return null;
    }
  },

  async sendGeneratedHtml(promptText, htmlContent, workerId) {
    try {
      const res = await fetch(`${this.BASE_URL}/save-article`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: promptText, html: htmlContent, worker_id: workerId })
      });
      if (!res.ok) {
        try {
          const errData = await res.json();
          return { status: "error", message: errData.message || "HTTP Error", reason: errData.reason };
        } catch (e) {
          return { status: "error", message: `HTTP Error ${res.status}` };
        }
      }
      return await res.json();
    } catch (e) {
      Logger.error("Failed to save article", e);
      return { status: "error", message: e.message || "Network Error" };
    }
  }
};
if (typeof window !== 'undefined') window.ApiClient = ApiClient;
