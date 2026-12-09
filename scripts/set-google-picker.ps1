# Loads the Google Picker settings (Admin -> Google connection -> Choose folder) into the Worker secrets.
# Usage (from the project folder):
#   powershell -ExecutionPolicy Bypass -File scripts/set-google-picker.ps1
# It asks for the API key (typed hidden, never printed) and the Cloud project number (App ID).
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

$secure = Read-Host "Google Picker API key (hidden)" -AsSecureString
$apiKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
if (-not $apiKey.Trim()) { throw "No API key given" }
$appId = (Read-Host "Project number (App ID, digits only)").Trim()
if ($appId -notmatch '^\d+$') { throw "The project number is digits only (IAM & Admin -> Settings)" }

Write-Host "Setting GOOGLE_PICKER_API_KEY..."
$apiKey.Trim() | npx wrangler secret put GOOGLE_PICKER_API_KEY
if ($LASTEXITCODE -ne 0) { throw "Could not set GOOGLE_PICKER_API_KEY" }
$apiKey = $null

Write-Host "Setting GOOGLE_APP_ID..."
$appId | npx wrangler secret put GOOGLE_APP_ID
if ($LASTEXITCODE -ne 0) { throw "Could not set GOOGLE_APP_ID" }

Write-Host "`nDone. Open Admin -> Google connection and press Choose folder." -ForegroundColor Green
