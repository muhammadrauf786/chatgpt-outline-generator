const GenerationObserver = {
  observer: null,
  isGenerating: false,
  hasSeenStopButton: false,
  fallbackTimer: null,
  lastUpdateTime: 0,

  startWatching() {
    if (this.observer) {
      try {
        this.observer.disconnect();
      } catch (e) {
        Logger.error("Failed to disconnect existing observer:", e);
      }
      this.observer = null;
    }

    Logger.info("Started observing DOM for generation status...");
    this.isGenerating = true;
    this.hasSeenStopButton = false;
    this.lastUpdateTime = 0;
    
    const targetNode = document.body;
    const config = { childList: true, subtree: true };
    
    this.observer = new MutationObserver((mutationsList) => {
      const stopBtn = document.querySelector('button[aria-label="Stop generating"], button[aria-label="Stop answering"], button[aria-label="Stop streaming"], button[data-testid="stop-button"]');
      
      if (this.isGenerating) {
        if (stopBtn) {
          if (!this.hasSeenStopButton) {
            Logger.info("Stop button detected. Generation is active.");
            this.hasSeenStopButton = true;
          }
          const now = Date.now();
          if (now - this.lastUpdateTime > 5000) {
            this.lastUpdateTime = now;
            chrome.runtime.sendMessage({ action: "UPDATE_ACTIVITY_TIME" }).catch(() => {});
          }
        } else if (this.hasSeenStopButton && !stopBtn) {
          // Stop button was there and now it's gone. Generation finished.
          Logger.info("Stop button disappeared. Generation finished.");
          this.isGenerating = false;
          this.observer.disconnect();
          if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
          
          setTimeout(() => this.onGenerationComplete(), 2000);
        }
      }
    });
    
    this.observer.observe(targetNode, config);
    
    // Fallback: If for some reason the stop button never appears but we've waited long enough
    this.fallbackTimer = setTimeout(() => {
      if (this.isGenerating && !this.hasSeenStopButton) {
        Logger.warn("Stop button never appeared. Force triggering completion check.");
        this.isGenerating = false;
        if (this.observer) this.observer.disconnect();
        this.onGenerationComplete();
      }
    }, 60000);
  },

  waitForInternetAndReload() {
    Logger.warn("Internet offline or generation failed. Waiting for internet to reconnect...");
    const interval = setInterval(async () => {
      let isOnline = navigator.onLine;
      if (isOnline) {
        try {
          await fetch("https://www.google.com", { mode: 'no-cors', cache: 'no-cache', signal: AbortSignal.timeout(3000) });
          Logger.info("Internet connection is back! Reload trigger disabled.");
          clearInterval(interval);
          // window.location.reload();
        } catch (e) {
          // Still offline
        }
      }
    }, 5000);
  },

  async onGenerationComplete() {
    Logger.info("Generation complete. Extracting HTML...");
    
    // 1. EXTRACT
    if (!window.HtmlExtractor) {
        Logger.error("HtmlExtractor module missing!");
        return;
    }
    const content = window.HtmlExtractor.extractLatest();
    
    // Basic connectivity and extraction validation
    if (!navigator.onLine || !window.ContentValidator.isContentValid(content)) {
      this.waitForInternetAndReload();
      return;
    }
    
    // 2. VALIDATE REFUSAL
    const refusalCheck = window.ContentValidator.checkRefusal(content);
    if (refusalCheck.failed) {
      Logger.error("AI refusal/limitation detected in response. Skipping this prompt immediately.");
      chrome.storage.local.remove('validation_retry_count');
      chrome.runtime.sendMessage({ 
        action: "GENERATION_SKIPPED",
        data: {
          prompt: window.currentPromptText,
          reason: refusalCheck.reason
        }
      });
      return;
    }
    
    // 3. NO CLEANING IN EXTENSION (Moved to Python)
    const rawContent = content;
    
    // 4. VALIDATE ARTICLE FORMAT
    const retryPrompt = window.ContentValidator.validateArticle(rawContent, window.currentPromptText);
    
    chrome.storage.local.get(['validation_retry_count', 'active_prompt'], async (res) => {
        let retryCount = res.validation_retry_count || 0;
        
        // Handle Retry
        if (retryPrompt) {
            if (retryCount < 3) {
                retryCount++;
                chrome.storage.local.set({ validation_retry_count: retryCount });
                Logger.warn(`Validation failed (Attempt ${retryCount}/3). Reason: ${retryPrompt}`);
                
                if (window.PromptInjector && window.PromptInjector.injectRetry) {
                    window.PromptInjector.injectRetry(retryPrompt);
                } else {
                    Logger.error("PromptInjector.injectRetry is not available.");
                }
            } else {
                Logger.error("Validation failed 3 times! Skipping this prompt.");
                chrome.storage.local.remove('validation_retry_count');
                
                chrome.runtime.sendMessage({ 
                    action: "GENERATION_SKIPPED",
                    data: {
                        prompt: res.active_prompt || window.currentPromptText,
                        reason: retryPrompt
                    }
                });
            }
            return;
        }
        
        // 5. SUBMIT TO API
        chrome.storage.local.remove('validation_retry_count');
        Logger.info("Extracted HTML successfully. Triggering next campaign step.");
        
        if (!window.ApiSubmitter) {
            Logger.error("ApiSubmitter module missing!");
            return;
        }
        
        const submitResult = await window.ApiSubmitter.submitArticle(rawContent);
        
        if (submitResult === "retrying") {
            // Already handled by ApiSubmitter
            return;
        }
        
        // 6. NOTIFY BACKGROUND
        if (submitResult === true) {
          chrome.runtime.sendMessage({ action: "GENERATION_FINISHED" });
        } else {
          chrome.runtime.sendMessage({ action: "GENERATION_FAILED" });
        }
    });
  }
};

if (typeof window !== 'undefined') window.GenerationObserver = GenerationObserver;
