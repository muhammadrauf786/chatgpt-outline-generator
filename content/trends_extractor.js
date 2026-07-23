Logger.info("Trends Extractor loaded.");

function extractTrends() {
  const rows = document.querySelectorAll('table tbody tr');
  if (!rows || rows.length === 0) return false;

  const keywords = [];
  rows.forEach(row => {
    // The keyword title is usually in the second column
    const titleCell = row.querySelector('td:nth-child(2) div:first-child');
    if (titleCell && titleCell.innerText) {
      keywords.push(titleCell.innerText.trim());
    } else {
      // Fallback selector
      const alternative = row.querySelector('.mZ3RIc');
      if (alternative && alternative.innerText) {
        keywords.push(alternative.innerText.trim());
      }
    }
  });

  // Return unique keywords
  return [...new Set(keywords)];
}

async function extractAllPages(maxPages = 5, delayMs = 2000) {
  Logger.info(`Starting pagination extraction for up to ${maxPages} pages...`);
  let allKeywords = new Set();
  
  for (let i = 0; i < maxPages; i++) {
    // 1. Extract keywords from current page
    const currentKeywords = extractTrends();
    if (currentKeywords && currentKeywords.length > 0) {
      currentKeywords.forEach(kw => allKeywords.add(kw));
    }
    
    // 2. Find the Next Page button
    const nextBtn = document.querySelector('button[aria-label="Go to next page"], button[aria-label="Next page"]');
    
    // Check if we hit the end
    if (!nextBtn || nextBtn.disabled || nextBtn.getAttribute('aria-disabled') === 'true') {
      Logger.info("No more pages available. Stopping pagination.");
      break;
    }
    
    // 3. Click next and wait for DOM update
    Logger.info(`Clicking Next Page... (${i+1}/${maxPages-1})`);
    nextBtn.click();
    await new Promise(r => setTimeout(r, delayMs));
  }
  
  const finalKeywords = Array.from(allKeywords);
  
  if (finalKeywords.length > 0) {
    Logger.info(`Successfully extracted ${finalKeywords.length} total keywords:`, finalKeywords);
    chrome.runtime.sendMessage({
      action: "TRENDS_EXTRACTED",
      data: { keywords: finalKeywords }
    });
  } else {
    Logger.warn("Failed to extract any keywords after pagination.");
    chrome.runtime.sendMessage({
      action: "TRENDS_FAILED",
      data: { reason: "No keywords found across pages." }
    });
  }
}

// Start the extraction process automatically when the script loads
// Wait a bit first to let initial rows render (15 seconds to allow full load)
setTimeout(() => {
  extractAllPages();
}, 15000);
