const HtmlExtractor = {
  extractLatest() {
    Logger.info("Extracting the latest assistant response");
    
    // Try multiple selectors for assistant messages
    let assistantMessages = document.querySelectorAll('div[data-message-author-role="assistant"], [data-message-author-role="assistant"]');
    
    if (assistantMessages.length === 0) {
      assistantMessages = document.querySelectorAll('article');
    }
    
    if (assistantMessages.length === 0) {
      const markdownBlocks = document.querySelectorAll('.markdown');
      if (markdownBlocks.length > 0) {
        const latestMarkdown = markdownBlocks[markdownBlocks.length - 1];
        const codeBlock = latestMarkdown.querySelector('code');
        if (codeBlock) return codeBlock.innerText || codeBlock.textContent || "";
        return latestMarkdown.innerText || latestMarkdown.textContent || "";
      }
      Logger.error("No assistant messages found.");
      return "";
    }
    
    const latestMessage = assistantMessages[assistantMessages.length - 1];
    
    const markdownContainer = latestMessage.querySelector('.markdown');
    if (markdownContainer) {
      const codeBlock = markdownContainer.querySelector('code');
      if (codeBlock) {
        return codeBlock.innerText || codeBlock.textContent || "";
      }
      return markdownContainer.innerText || markdownContainer.textContent || "";
    }
    
    const codeBlock = latestMessage.querySelector('code');
    if (codeBlock) {
      return codeBlock.innerText || codeBlock.textContent || "";
    }
    
    return latestMessage.innerText || latestMessage.textContent || "";
  }
};
if (typeof window !== 'undefined') window.HtmlExtractor = HtmlExtractor;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "INJECT_PROMPT") {
    if (window.PromptInjector) {
      window.currentPromptText = request.data.prompt;
      window.currentWorkerId = request.data.workerId;
      window.PromptInjector.inject(request.data.prompt).then((result) => {
        if (result === false) {
          sendResponse({ status: "navigating" });
        } else {
          sendResponse({ status: "success" });
        }
      });
      return true; // Keep message channel open for async response
    }
  }
});
