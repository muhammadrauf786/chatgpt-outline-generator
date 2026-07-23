const ApiSubmitter = {
  async submitArticle(cleanedContent) {
    if (!window.ApiClient) {
      Logger.error("ApiClient not found");
      return false;
    }

    const result = await window.ApiClient.sendGeneratedHtml(
      window.currentPromptText || 'campaign-keyword',
      cleanedContent,
      window.currentWorkerId || 'unknown_worker'
    );

    if (result && result.status === "error") {
      Logger.warn("Backend rejected the HTML. Reason:", result.message, result.reason);
      
      if (result.message === "RETRY_REQUIRED" || result.message === "REJECTED_QUEUE_END") {
          // Tell generation observer to skip this prompt and move on so Python can assign the next one.
          Logger.warn("Backend validation failed. Skipping this prompt so it can be retried later.");
          chrome.storage.local.remove('validation_retry_count');
          chrome.runtime.sendMessage({ 
              action: "GENERATION_SKIPPED",
              data: {
                  prompt: window.currentPromptText,
                  reason: result.reason
              }
          });
          return "retrying"; // Signal that we are handling it via skip
      }
      return false; // General failure
    } else if (!result) {
      Logger.warn("Backend returned empty or invalid response.");
      return false;
    }
    
    return true; // Success
  }
};

if (typeof window !== 'undefined') window.ApiSubmitter = ApiSubmitter;
