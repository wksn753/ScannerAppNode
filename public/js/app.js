let discovering = false;
let browser = null;
let activeScans = {};

async function startDiscovery() {
  const statusEl = document.getElementById("status");
  const scanBtn = document.getElementById("scanBtn");

  statusEl.className = "status scanning";
  statusEl.textContent = "Discovering...";
  scanBtn.disabled = true;

  try {
    const response = await fetch("/api/discover", { method: "POST" });
    const data = await response.json();

    if (data.success) {
      setTimeout(refreshList, 2000);
    }
  } catch (error) {
    console.error("Discovery failed:", error);
  }
}

async function stopDiscovery() {
  const statusEl = document.getElementById("status");
  const scanBtn = document.getElementById("scanBtn");

  try {
    await fetch("/api/stop", { method: "POST" });
    statusEl.className = "status idle";
    statusEl.textContent = "Idle";
    scanBtn.disabled = false;
  } catch (error) {
    console.error("Stop failed:", error);
  }
}

async function refreshList() {
  const statusEl = document.getElementById("status");
  const scanBtn = document.getElementById("scanBtn");

  try {
    const response = await fetch("/api/scanners");
    const scanners = await response.json();
    displayScanners(scanners);

    statusEl.className = "status idle";
    statusEl.textContent = `Found ${scanners.length} scanner(s)`;
    scanBtn.disabled = false;
  } catch (error) {
    console.error("Refresh failed:", error);
  }
}

function displayScanners(scanners) {
  const container = document.getElementById("scanners");

  if (scanners.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">🔍</div>
        <div class="empty-state-text">No scanners found. Click "Start Discovery" to search for eSCL-compatible scanners on your network.</div>
      </div>
    `;
    return;
  }

  container.innerHTML = scanners
    .map(
      (scanner) => `
    <div class="scanner-card" id="scanner-${scanner.host}-${scanner.port}">
      <div class="scanner-header">
        <div class="scanner-icon">🖨️</div>
        <div class="scanner-name">${scanner.name}</div>
      </div>
      <div class="scanner-details">
        <div class="detail-row">
          <div class="detail-label">Manufacturer:</div>
          <div class="detail-value">${scanner.manufacturer || "N/A"}</div>
        </div>
        <div class="detail-row">
          <div class="detail-label">Model:</div>
          <div class="detail-value">${scanner.model || "N/A"}</div>
        </div>
        <div class="detail-row">
          <div class="detail-label">IP Address:</div>
          <div class="detail-value">${scanner.host}:${scanner.port}</div>
        </div>
        <div class="detail-row">
          <div class="detail-label">eSCL URL:</div>
          <div class="detail-value">${scanner.url}</div>
        </div>
        ${
          scanner.capabilities
            ? `
        <div class="detail-row">
          <div class="detail-label">Capabilities:</div>
          <div class="capabilities">
            ${scanner.capabilities
              .map((cap) => `<span class="capability-tag">${cap}</span>`)
              .join("")}
          </div>
        </div>
        `
            : ""
        }
      </div>
      
      <div class="scan-controls">
        <div class="scan-settings">
          <label>
            Format:
            <select id="format-${scanner.host}-${scanner.port}">
              <option value="application/pdf">PDF</option>
              <option value="image/jpeg">JPEG</option>
              <option value="image/png">PNG</option>
            </select>
          </label>
          <label>
            Resolution:
            <select id="resolution-${scanner.host}-${scanner.port}">
              <option value="150">150 DPI</option>
              <option value="300" selected>300 DPI</option>
              <option value="600">600 DPI</option>
            </select>
          </label>
          <label>
            Color Mode:
            <select id="colorMode-${scanner.host}-${scanner.port}">
              <option value="RGB24">Color</option>
              <option value="Grayscale8">Grayscale</option>
              <option value="BlackAndWhite1">Black & White</option>
            </select>
          </label>
        </div>
        <button class="scan-button" onclick="startScan('${scanner.host}', '${
        scanner.port
      }')">
          📄 Start Scan
        </button>
      </div>
      
      <div id="scan-status-${scanner.host}-${
        scanner.port
      }" class="scan-status" style="display: none;">
        <div class="scan-progress">
          <div class="progress-bar">
            <div class="progress-fill" id="progress-${scanner.host}-${
        scanner.port
      }"></div>
          </div>
          <div class="progress-text" id="progress-text-${scanner.host}-${
        scanner.port
      }">Preparing scan...</div>
        </div>
      </div>
    </div>
  `
    )
    .join("");
}

async function startScan(host, port) {
  const statusDiv = document.getElementById(`scan-status-${host}-${port}`);
  const progressText = document.getElementById(`progress-text-${host}-${port}`);
  const progressFill = document.getElementById(`progress-${host}-${port}`);

  const format = document.getElementById(`format-${host}-${port}`).value;
  const resolution = document.getElementById(
    `resolution-${host}-${port}`
  ).value;
  const colorMode = document.getElementById(`colorMode-${host}-${port}`).value;

  statusDiv.style.display = "block";
  progressText.textContent = "Initiating scan...";
  progressFill.style.width = "10%";

  try {
    // Start scan job
    const response = await fetch(`/api/scanner/${host}/${port}/scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ format, resolution, colorMode }),
    });

    const data = await response.json();

    if (!data.success) {
      throw new Error(data.message || "Failed to start scan");
    }

    progressText.textContent = "Scanning in progress...";
    progressFill.style.width = "50%";

    // Wait a bit for the scan to complete
    await new Promise((resolve) => setTimeout(resolve, 3000));

    progressText.textContent = "Downloading scanned document...";
    progressFill.style.width = "80%";

    // Download the scanned document
    const downloadUrl = `/api/download-scan?jobUrl=${encodeURIComponent(
      data.jobLocation
    )}`;

    // Create a temporary link and trigger download
    const a = document.createElement("a");
    a.href = downloadUrl;
    a.download = `scan_${Date.now()}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    progressText.textContent = "Scan completed! ✓";
    progressFill.style.width = "100%";

    // Hide status after 3 seconds
    setTimeout(() => {
      statusDiv.style.display = "none";
      progressFill.style.width = "0%";
    }, 3000);
  } catch (error) {
    console.error("Scan failed:", error);
    progressText.textContent = `Scan failed: ${error.message}`;
    progressFill.style.width = "100%";
    progressFill.style.background = "#ef4444";
  }
}

// Auto-refresh on page load
refreshList();
