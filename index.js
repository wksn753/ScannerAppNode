// server.js
const express = require("express");
const axios = require("axios");
const bonjour = require("bonjour")();
const xml2js = require("xml2js");
const https = require("https");
const path = require("path");

const app = express();
const PORT = 3000;

// Store discovered scanners
let discoveredScanners = [];

// Configure axios to ignore SSL certificate errors (common with eSCL devices)
const httpsAgent = new https.Agent({
  rejectUnauthorized: false,
});

// Set up EJS as template engine
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// Middleware
app.use(express.json());
app.use(express.static("public"));

// Routes
app.get("/", (req, res) => {
  res.render("index", {
    title: "eSCL Scanner Discovery",
    scanners: discoveredScanners,
  });
});

// API: Start discovery
app.post("/api/discover", (req, res) => {
  discoveredScanners = [];

  // Browse for eSCL/AirPrint scanners
  const browser = bonjour.find(
    { type: "uscan", protocol: "tcp" },
    async (service) => {
      console.log("Found eSCL scanner:", service.name);

      const scannerInfo = {
        name: service.name,
        host: service.addresses?.[0] || service.host,
        port: service.port,
        txt: service.txt,
        url: `http://${service.addresses?.[0] || service.host}:${
          service.port
        }/eSCL/`,
      };

      // Try to get scanner capabilities
      try {
        const capabilitiesUrl = `${scannerInfo.url}ScannerCapabilities`;
        const response = await axios.get(capabilitiesUrl, {
          timeout: 5000,
          httpsAgent: httpsAgent,
        });

        // Parse XML response
        const parser = new xml2js.Parser();
        const result = await parser.parseStringPromise(response.data);

        // Extract useful information
        if (result.scan && result.scan.ScannerCapabilities) {
          const caps = result.scan.ScannerCapabilities[0];
          scannerInfo.manufacturer = caps.MakeAndModel?.[0]?.Manufacturer?.[0];
          scannerInfo.model = caps.MakeAndModel?.[0]?.ModelName?.[0];
          scannerInfo.serialNumber = caps.SerialNumber?.[0];

          // Extract supported document formats
          const platen = caps.Platen?.[0];
          if (platen && platen.PlatenInputCaps?.[0]?.DocumentFormatExt) {
            scannerInfo.capabilities =
              platen.PlatenInputCaps[0].DocumentFormatExt.map(
                (format) => format.DocumentFormat?.[0] || "Unknown"
              );
          }
        }
      } catch (error) {
        console.log(
          "Could not fetch capabilities for",
          service.name,
          error.message
        );
      }

      // Add to discovered scanners if not already present
      if (
        !discoveredScanners.find(
          (s) => s.host === scannerInfo.host && s.port === scannerInfo.port
        )
      ) {
        discoveredScanners.push(scannerInfo);
      }
    }
  );

  res.json({ success: true, message: "Discovery started" });
});

// API: Stop discovery
app.post("/api/stop", (req, res) => {
  bonjour.destroy();
  res.json({ success: true, message: "Discovery stopped" });
});

// API: Get discovered scanners
app.get("/api/scanners", (req, res) => {
  res.json(discoveredScanners);
});

// API: Get scanner capabilities
app.get("/api/scanner/:host/:port/capabilities", async (req, res) => {
  const { host, port } = req.params;
  const url = `http://${host}:${port}/eSCL/ScannerCapabilities`;

  try {
    const response = await axios.get(url, {
      timeout: 5000,
      httpsAgent: httpsAgent,
    });

    const parser = new xml2js.Parser();
    const result = await parser.parseStringPromise(response.data);

    res.json(result);
  } catch (error) {
    res.status(500).json({
      error: "Failed to fetch capabilities",
      message: error.message,
    });
  }
});

// API: Initiate scan
app.post("/api/scanner/:host/:port/scan", async (req, res) => {
  const { host, port } = req.params;
  const {
    format = "application/pdf",
    resolution = 300,
    colorMode = "RGB24",
  } = req.body;

  const scanSettings = `<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm">
  <pwg:Version>2.0</pwg:Version>
  <pwg:ScanRegions>
    <pwg:ScanRegion>
      <pwg:XOffset>0</pwg:XOffset>
      <pwg:YOffset>0</pwg:YOffset>
      <pwg:Width>2550</pwg:Width>
      <pwg:Height>3300</pwg:Height>
    </pwg:ScanRegion>
  </pwg:ScanRegions>
  <pwg:InputSource>Platen</pwg:InputSource>
  <scan:ColorMode>${colorMode}</scan:ColorMode>
  <scan:XResolution>${resolution}</scan:XResolution>
  <scan:YResolution>${resolution}</scan:YResolution>
  <pwg:DocumentFormat>${format}</pwg:DocumentFormat>
</scan:ScanSettings>`;

  try {
    const url = `http://${host}:${port}/eSCL/ScanJobs`;
    const response = await axios.post(url, scanSettings, {
      headers: { "Content-Type": "text/xml" },
      timeout: 10000,
      httpsAgent: httpsAgent,
      maxRedirects: 0,
      validateStatus: (status) => status === 201,
    });

    const location = response.headers.location;
    if (!location) {
      throw new Error("No location header in response");
    }

    res.json({
      success: true,
      jobLocation: location,
      message: "Scan job created successfully",
    });
  } catch (error) {
    res.status(500).json({
      error: "Failed to initiate scan",
      message: error.message,
    });
  }
});

// API: Get scan job status
app.get("/api/scan-job-status", async (req, res) => {
  const { jobUrl } = req.query;

  if (!jobUrl) {
    return res.status(400).json({ error: "Job URL is required" });
  }

  try {
    const response = await axios.get(jobUrl, {
      timeout: 5000,
      httpsAgent: httpsAgent,
    });

    const parser = new xml2js.Parser();
    const result = await parser.parseStringPromise(response.data);

    res.json(result);
  } catch (error) {
    res.status(500).json({
      error: "Failed to get job status",
      message: error.message,
    });
  }
});

// API: Download scanned document
app.get("/api/download-scan", async (req, res) => {
  const { jobUrl } = req.query;

  if (!jobUrl) {
    return res.status(400).json({ error: "Job URL is required" });
  }

  const documentUrl = jobUrl.endsWith("/")
    ? `${jobUrl}NextDocument`
    : `${jobUrl}/NextDocument`;

  try {
    const response = await axios.get(documentUrl, {
      responseType: "arraybuffer",
      timeout: 30000,
      httpsAgent: httpsAgent,
    });

    const contentType = response.headers["content-type"] || "application/pdf";
    const extension = contentType.includes("pdf")
      ? "pdf"
      : contentType.includes("jpeg")
      ? "jpg"
      : contentType.includes("png")
      ? "png"
      : "bin";

    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="scan_${Date.now()}.${extension}"`
    );
    res.send(Buffer.from(response.data));
  } catch (error) {
    res.status(500).json({
      error: "Failed to download scan",
      message: error.message,
    });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(
    `eSCL Scanner Discovery Server running on http://localhost:${PORT}`
  );
  console.log("Starting automatic scanner discovery...");

  // Auto-start discovery on server launch
  const browser = bonjour.find(
    { type: "uscan", protocol: "tcp" },
    async (service) => {
      console.log("Found eSCL scanner:", service.name);

      const scannerInfo = {
        name: service.name,
        host: service.addresses?.[0] || service.host,
        port: service.port,
        txt: service.txt,
        url: `http://${service.addresses?.[0] || service.host}:${
          service.port
        }/eSCL/`,
      };

      try {
        const capabilitiesUrl = `${scannerInfo.url}ScannerCapabilities`;
        const response = await axios.get(capabilitiesUrl, {
          timeout: 5000,
          httpsAgent: httpsAgent,
        });

        const parser = new xml2js.Parser();
        const result = await parser.parseStringPromise(response.data);

        if (result.scan && result.scan.ScannerCapabilities) {
          const caps = result.scan.ScannerCapabilities[0];
          scannerInfo.manufacturer = caps.MakeAndModel?.[0]?.Manufacturer?.[0];
          scannerInfo.model = caps.MakeAndModel?.[0]?.ModelName?.[0];
          scannerInfo.serialNumber = caps.SerialNumber?.[0];

          const platen = caps.Platen?.[0];
          if (platen && platen.PlatenInputCaps?.[0]?.DocumentFormatExt) {
            scannerInfo.capabilities =
              platen.PlatenInputCaps[0].DocumentFormatExt.map(
                (format) => format.DocumentFormat?.[0] || "Unknown"
              );
          }
        }
      } catch (error) {
        console.log("Could not fetch capabilities for", service.name);
      }

      if (
        !discoveredScanners.find(
          (s) => s.host === scannerInfo.host && s.port === scannerInfo.port
        )
      ) {
        discoveredScanners.push(scannerInfo);
        console.log("Added scanner:", scannerInfo.name, "at", scannerInfo.host);
      }
    }
  );
});





