document.addEventListener('DOMContentLoaded', () => {
  // Fetch current worker ID
  chrome.runtime.sendMessage({ action: "GET_WORKER_ID" }, (response) => {
    if (response && response.worker_id) {
      document.getElementById('worker-id-input').value = response.worker_id;
    }
  });

  // Save worker ID
  document.getElementById('save-worker-id').addEventListener('click', () => {
    const newId = document.getElementById('worker-id-input').value.trim();
    if (newId) {
      chrome.runtime.sendMessage({ action: "SET_WORKER_ID", worker_id: newId }, (response) => {
        alert("Worker ID saved! Please reload tabs to apply.");
      });
    }
  });



  // Get current status/progress
  chrome.runtime.sendMessage({ action: "GET_CURRENT_STATUS" }, (response) => {
    if (response && response.status) {
      document.getElementById('status-display').innerText = "Status: " + response.status;
    }
  });
});
