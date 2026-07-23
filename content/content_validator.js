const ContentValidator = {
  isContentValid(content) {
    return true; // Moved to Python
  },

  checkRefusal(content) {
    return { failed: false }; // Moved to Python
  },

  validateArticle(rawContent, originalPrompt) {
    return ""; // Moved to Python, no more local retries
  }
};

if (typeof window !== 'undefined') window.ContentValidator = ContentValidator;

