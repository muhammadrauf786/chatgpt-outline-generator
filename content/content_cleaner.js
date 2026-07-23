const ContentCleaner = {
  cleanHTML(content) {
    if (!content) return "";
    
    // Remove specific metadata tags
    let stripMeta = content.replace(/<meta[^>]*>/gi, "");
    
    // Strip all HTML tags to get pure text for word count
    let pureText = stripMeta.replace(/<[^>]*>?/gm, "");
    
    // Clean specific patterns from the content
    let cleanedContent = content
        .replace(/:contentReference\[.*?\]/gi, "")
        .replace(/\[oaicite:.*?\]/gi, "")
        .replace(/【\d+†[^】]*】/g, "")
        .replace(/\[\d+\]\s*(?=[A-Z.,\s])/g, "") // [1] [2] style references
        .replace(/\s*\?\d+\?source\?/g, "")
        .replace(/\s{2,}/g, " ")
        .trim();
        
    return {
      cleanedHtml: cleanedContent,
      pureText: pureText
    };
  }
};

if (typeof window !== 'undefined') window.ContentCleaner = ContentCleaner;
