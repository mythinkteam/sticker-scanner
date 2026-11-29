# Tiny web server for the Sticker Scanner app. Uses only what ships with Windows (no Python needed).
# Serves this folder on port 8000 to devices on the same Wi-Fi.
$ErrorActionPreference = 'Stop'
$port = 8000
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

$types = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css'
  '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.json' = 'application/json'; '.webmanifest' = 'application/manifest+json'
  '.md' = 'text/plain; charset=utf-8'; '.ico' = 'image/x-icon'; '.svg' = 'image/svg+xml'
}

Write-Host ''
Write-Host ' Sticker Scanner - local server' -ForegroundColor Cyan
Write-Host ' ------------------------------'
Write-Host ' On your phone (same Wi-Fi), open one of these in Chrome:'
$ips = @()
try {
  $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
    Select-Object -ExpandProperty IPAddress
} catch {
  $ips = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
    Where-Object { $_.AddressFamily -eq 'InterNetwork' -and $_.ToString() -notlike '127.*' } | ForEach-Object { $_.ToString() }
}
foreach ($ip in $ips) { Write-Host ("     http://{0}:{1}" -f $ip, $port) -ForegroundColor Green }
Write-Host ''
Write-Host ' If Windows asks about the firewall, click "Allow".'
Write-Host ' Keep this window open while scanning. Close it to stop.'
Write-Host ''

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $port)
$listener.Start()

while ($true) {
  $client = $listener.AcceptTcpClient()
  try {
    $client.ReceiveTimeout = 5000
    $stream = $client.GetStream()
    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
    $requestLine = $reader.ReadLine()
    while ($true) { $h = $reader.ReadLine(); if ($h -eq $null -or $h -eq '') { break } }
    if (-not $requestLine) { continue }
    $path = ($requestLine -split ' ')[1]
    if (-not $path) { $path = '/' }
    $path = [System.Uri]::UnescapeDataString(($path -split '\?')[0])
    if ($path -eq '/') { $path = '/index.html' }
    $file = Join-Path $root ($path.TrimStart('/') -replace '/', '\')
    $full = [System.IO.Path]::GetFullPath($file)
    if ($full.StartsWith($root) -and (Test-Path -LiteralPath $full -PathType Leaf)) {
      $body = [System.IO.File]::ReadAllBytes($full)
      $ext = [System.IO.Path]::GetExtension($full).ToLower()
      $type = $types[$ext]; if (-not $type) { $type = 'application/octet-stream' }
      $status = '200 OK'
    } else {
      $body = [System.Text.Encoding]::UTF8.GetBytes('Not found')
      $type = 'text/plain'; $status = '404 Not Found'
    }
    $head = "HTTP/1.1 $status`r`nContent-Type: $type`r`nContent-Length: $($body.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
    $hb = [System.Text.Encoding]::ASCII.GetBytes($head)
    $stream.Write($hb, 0, $hb.Length)
    $stream.Write($body, 0, $body.Length)
    $stream.Flush()
    Write-Host (" {0}  {1}" -f $status.Substring(0,3), $path)
  } catch {
    Write-Host (" error: {0}" -f $_.Exception.Message) -ForegroundColor Yellow
  } finally {
    $client.Close()
  }
}
