const PromptInjector = {
  findNewChatButton() {
    // 1. Try standard CSS selectors first
    let btn = document.querySelector(
      '[data-testid="create-new-chat-button"]' + 
      ', [data-testid="sidebar-new-chat-button"]' +
      ', button[aria-label*="New chat" i]' + 
      ', button[aria-label*="New Chat" i]' + 
      ', a[aria-label*="New chat" i]' + 
      ', a[aria-label*="New Chat" i]' + 
      ', [aria-label="New chat"]' +
      ', [aria-label="New Chat"]' +
      ', [title="New chat"]' +
      ', [title="New Chat"]' +
      ', a[href="/"]' +
      ', a[href="https://chatgpt.com"]' +
      ', a[href="https://chatgpt.com/"]'
    );
    if (btn) return btn;

    // 2. Search buttons, links, div/span elements by text/attributes
    const elements = document.querySelectorAll('button, a, div[role="button"], span, div');
    for (const el of elements) {
      // Skip sidebar history items that contain "/c/" or "/g/" in their href
      const href = el.getAttribute('href') || '';
      if (href.includes('/c/') || href.includes('/g/')) {
        continue;
      }
      
      const text = (el.innerText || el.textContent || '').trim().toLowerCase();
      const label = (el.getAttribute('aria-label') || '').toLowerCase();
      const title = (el.getAttribute('title') || '').toLowerCase();
      
      const isNewChatText = text === 'new chat' || text.startsWith('new chat\n') || text === 'create new chat' || text === 'start new chat';
      const isNewChatLabel = label.includes('new chat') || label === 'start new chat' || label === 'create new chat';
      const isNewChatTitle = title.includes('new chat');
      
      if (isNewChatText || isNewChatLabel || isNewChatTitle) {
        // Find closest clickable button/link if this is a nested span/div
        if (el.tagName === 'SPAN' || el.tagName === 'DIV') {
          const clickable = el.closest('button, a, [role="button"]');
          if (clickable) return clickable;
        }
        return el;
      }
    }
    return null;
  },

  async startNewChat() {
    Logger.info("Starting a new chat session.");
    // Check if we are inside a conversation (URL contains /c/ or /g/)
    const isInsideConversation = window.location.pathname.includes('/c/') || window.location.pathname.includes('/g/');
    if (!isInsideConversation) {
      Logger.info("Already in a new chat session.");
      return true;
    }

    const newChatBtn = this.findNewChatButton();
    if (newChatBtn) {
      Logger.info("New chat button found. Clicking...");
      try {
        newChatBtn.click();
      } catch (clickErr) {
        Logger.error("Failed to click New Chat button via JS .click():", clickErr);
      }
      
      // Wait up to 3 seconds for the URL to change (no longer containing /c/ or /g/)
      for (let i = 0; i < 30; i++) {
        const path = window.location.pathname;
        if (!path.includes('/c/') && !path.includes('/g/')) {
          Logger.info("Successfully navigated to new chat page via UI click.");
          await new Promise(resolve => setTimeout(resolve, 1500));
          return true;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    Logger.warn("Could not start a new chat via UI. Navigation fallback disabled to prevent full reload.");
    // window.location.href = "https://chatgpt.com/";
    // Wait briefly then return false
    await new Promise(resolve => setTimeout(resolve, 500));
    return false;
  },

  escapeHtml(text) {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')
      .replace(/\n/g, '<br>');
  },

  async injectRetry(text) {
    Logger.info("Attempting to inject retry prompt");
    const textArea = document.getElementById('prompt-textarea') || document.querySelector('div[contenteditable="true"]');
    if (!textArea) {
      Logger.error("Textarea not found on ChatGPT page.");
      return false;
    }

    textArea.focus();
    
    // Clear any existing text
    document.execCommand('selectAll', false, null);
    document.execCommand('delete', false, null);
    
    // 1. Try standard insertText
    let success = document.execCommand('insertText', false, text);
    
    // 2. Fire a simulated paste event for Lexical's internal state
    const pasteEvent = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer()
    });
    pasteEvent.clipboardData.setData('text/plain', text);
    textArea.dispatchEvent(pasteEvent);
    
    // 3. Fallback: Directly set innerText if the textarea is still empty
    if (!textArea.innerText.trim()) {
      Logger.warn("execCommand/paste failed, falling back to innerText");
      textArea.innerText = text;
    }
    
    // Trigger React/Lexical events
    textArea.dispatchEvent(new Event('input', { bubbles: true }));
    
    setTimeout(() => {
      const submitBtn = document.querySelector('button[data-testid="send-button"], button[data-testid="fruitjuice-send-button"], button[aria-label="Send message"], button[data-testid="composer-send-button"], button#composer-submit-button, button[aria-label="Send prompt"]');
      if (submitBtn) {
        submitBtn.removeAttribute('disabled'); // Ensure button is not disabled
        submitBtn.click();
        Logger.info("Retry prompt submitted successfully.");
        if (window.GenerationObserver) window.GenerationObserver.startWatching();
      } else {
        Logger.warn("Submit button not found.");
      }
    }, 1500);
    return true;
  },

  async inject(text) {
    Logger.info("Attempting to inject prompt directly");
    const chatReady = await this.startNewChat();
    if (!chatReady) {
      Logger.warn("Page is navigating to new chat. Injection will retry after page loads.");
      return false;
    }

    const textArea = document.getElementById('prompt-textarea') || document.querySelector('div[contenteditable="true"]');
    if (!textArea) {
      Logger.error("Textarea not found on ChatGPT page.");
      return false;
    }

    textArea.focus();
    
    // Clear any existing text
    document.execCommand('selectAll', false, null);
    document.execCommand('delete', false, null);
    
    // The most robust way to inject text into modern React/Lexical editors (ChatGPT)
    // 1. Try standard insertText
    let success = document.execCommand('insertText', false, text);
    
    // 2. Fire a simulated paste event for Lexical's internal state
    const pasteEvent = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer()
    });
    pasteEvent.clipboardData.setData('text/plain', text);
    textArea.dispatchEvent(pasteEvent);
    
    // 3. Fallback: Directly set innerText if the textarea is still empty
    if (!textArea.innerText.trim()) {
      Logger.warn("execCommand/paste failed, falling back to innerText");
      textArea.innerText = text;
    }
    
    // Trigger React/Lexical input events
    textArea.dispatchEvent(new Event('input', { bubbles: true }));
    
    setTimeout(() => {
      const submitBtn = document.querySelector('button[data-testid="send-button"], button[data-testid="fruitjuice-send-button"], button[aria-label="Send message"], button[data-testid="composer-send-button"], button#composer-submit-button, button[aria-label="Send prompt"]');
      if (submitBtn) {
        submitBtn.removeAttribute('disabled');
        submitBtn.click();
        Logger.info("Prompt submitted successfully.");
        if (window.GenerationObserver) window.GenerationObserver.startWatching();
      } else {
        Logger.warn("Submit button not found. Text might not have been injected properly.");
      }
    }, 1500);
    return true;
  }
};
if (typeof window !== 'undefined') window.PromptInjector = PromptInjector;
