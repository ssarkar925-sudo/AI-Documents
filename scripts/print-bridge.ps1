param(
  [Parameter(Mandatory = $true)]
  [string]$PdfPath,

  [Parameter(Mandatory = $true)]
  [string]$PrinterName
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $PdfPath)) {
  Write-Error "PDF file not found: $PdfPath"
  exit 1
}

try {
  $printer = Get-Printer -Name $PrinterName -ErrorAction Stop
  if (-not $printer) {
    Write-Error "Printer '$PrinterName' not found."
    exit 1
  }
} catch {
  Write-Error "Windows printer '$PrinterName' not found or Print Spooler unavailable: $($_.Exception.Message)"
  exit 1
}

$sumatraCandidates = @(
  "$env:LOCALAPPDATA\SumatraPDF\SumatraPDF.exe",
  "$env:ProgramFiles\SumatraPDF\SumatraPDF.exe",
  "${env:ProgramFiles(x86)}\SumatraPDF\SumatraPDF.exe"
)
$sumatraCmd = Get-Command SumatraPDF.exe -ErrorAction SilentlyContinue
if ($sumatraCmd) {
  $sumatraCandidates = @($sumatraCmd.Source) + $sumatraCandidates
}
$sumatraPath = $sumatraCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

if ($sumatraPath) {
  $proc = Start-Process -FilePath $sumatraPath -ArgumentList @('-print-to', $PrinterName, '-print-settings', 'noscale', '-silent', $PdfPath) -Wait -PassThru -WindowStyle Hidden
  if ($proc.ExitCode -ne 0) {
    Write-Error "SumatraPDF silent print failed with exit code $($proc.ExitCode)."
    exit $proc.ExitCode
  }
  Write-Output "Printed silently via SumatraPDF to '$PrinterName'."
  exit 0
}

$acroCandidates = @(
  "$env:ProgramFiles\Adobe\Acrobat DC\Acrobat\Acrobat.exe",
  "${env:ProgramFiles(x86)}\Adobe\Acrobat Reader DC\Reader\AcroRd32.exe",
  "$env:ProgramFiles\Adobe\Acrobat Reader DC\Reader\AcroRd32.exe"
)
$acroPath = $acroCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

if ($acroPath) {
  Start-Process -FilePath $acroPath -ArgumentList "/n /s /o /h /t `"$PdfPath`" `"$PrinterName`"" -WindowStyle Hidden
  Write-Output "Submitted silent print job via Adobe Reader to '$PrinterName'."
  exit 0
}

try {
  $proc = Start-Process -FilePath $PdfPath -Verb PrintTo -ArgumentList "`"$PrinterName`"" -WindowStyle Hidden -PassThru -ErrorAction Stop
  Start-Sleep -Seconds 2
  Write-Output "Submitted PrintTo job to '$PrinterName'."
  exit 0
} catch {
  Write-Error "No silent PDF print engine available (install SumatraPDF or set default PDF PrintTo handler): $($_.Exception.Message)"
  exit 1
}
