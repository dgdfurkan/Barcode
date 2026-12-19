<# : Jet Barkod Terminal Koprusu (Windows kurulum ve baslatma)
@echo off
setlocal
set "JBK_BAT=%~f0"
powershell -NoProfile -Command "$s = Get-Content -LiteralPath $env:JBK_BAT -Raw -Encoding UTF8; Invoke-Expression $s"
exit /b
#>

# Jet Barkod Terminal Köprüsü, Windows.
# Çift tıklamak yeter: ilk açılışta Node.js ve adb'yi resmi adreslerden
# indirir (nodejs.org, dl.google.com), köprüyü jetbarkod.com.tr'den alır,
# bilgisayar her açıldığında kendiliğinden başlatır. Yönetici izni istemez;
# her şey %LOCALAPPDATA%\JetBarkodKopru içinde durur.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
$Host.UI.RawUI.WindowTitle = 'Jet Barkod Terminal Köprüsü'

$kok = Join-Path $env:LOCALAPPDATA 'JetBarkodKopru'
$site = 'https://jetbarkod.com.tr'
$port = 47123

function Yaz([string]$m, [string]$renk = 'Gray') { Write-Host ('  ' + $m) -ForegroundColor $renk }

# Ad 'Ac' olamaz: PowerShell'de Add-Content'in takma adı, işlevin önüne geçer
function ArsivAc([string]$zip, [string]$hedef) {
    New-Item -ItemType Directory -Force -Path $hedef | Out-Null
    $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
    if ($tar) { & $tar.Source -xf $zip -C $hedef; if ($LASTEXITCODE -eq 0) { return } }
    Expand-Archive -LiteralPath $zip -DestinationPath $hedef -Force
}

function CalisiyorMu {
    $c = New-Object Net.Sockets.TcpClient
    try { return $c.ConnectAsync('127.0.0.1', $port).Wait(700) } catch { return $false } finally { $c.Close() }
}

try {
    Write-Host ''
    Yaz 'JET BARKOD TERMİNAL KÖPRÜSÜ' 'Cyan'
    Write-Host ''
    New-Item -ItemType Directory -Force -Path $kok | Out-Null

    if (CalisiyorMu) {
        Yaz 'Köprü zaten çalışıyor. Bu pencere kapanabilir.' 'Green'
        Start-Sleep -Seconds 4
        exit 0
    }

    # 1) Node.js (taşınabilir, sisteme kurulmaz)
    $node = Join-Path $kok 'node\node.exe'
    if (-not (Test-Path $node)) {
        $sistem = Get-Command node.exe -ErrorAction SilentlyContinue
        if ($sistem) { $node = $sistem.Source }
        else {
            Yaz 'Node.js indiriliyor (yalnız ilk sefer, yaklaşık 30 MB)...'
            $mimari = switch ($env:PROCESSOR_ARCHITECTURE) { 'ARM64' { 'arm64' } 'x86' { 'x86' } default { 'x64' } }
            $adres = 'https://nodejs.org/dist/latest-v22.x/'
            $liste = (Invoke-WebRequest -UseBasicParsing ($adres + 'SHASUMS256.txt')).Content
            $satir = ($liste -split "`n") | Where-Object { $_ -match ('node-v[\d.]+-win-' + $mimari + '\.zip\s*$') } | Select-Object -First 1
            if (-not $satir) { throw 'Node.js sürüm listesi okunamadı.' }
            $parca = $satir.Trim() -split '\s+'
            $zip = Join-Path $env:TEMP $parca[1]
            Invoke-WebRequest -UseBasicParsing ($adres + $parca[1]) -OutFile $zip
            if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $parca[0]) { throw 'İndirilen Node.js doğrulanamadı, tekrar dene.' }
            $gecici = Join-Path $kok 'node-gecici'
            Remove-Item $gecici -Recurse -Force -ErrorAction SilentlyContinue
            ArsivAc $zip $gecici
            Remove-Item (Join-Path $kok 'node') -Recurse -Force -ErrorAction SilentlyContinue
            $ic = Get-ChildItem -LiteralPath $gecici -Directory | Select-Object -First 1
            if (-not $ic) { throw 'Node.js arşivi açılamadı, tekrar dene.' }
            Move-Item -LiteralPath $ic.FullName -Destination (Join-Path $kok 'node')
            Remove-Item $gecici -Recurse -Force -ErrorAction SilentlyContinue
            Remove-Item $zip -Force -ErrorAction SilentlyContinue
            if (-not (Test-Path $node)) { throw 'Node.js kurulamadı, tekrar dene.' }
            Yaz 'Node.js hazır.' 'Green'
        }
    }

    # 2) adb (Google platform-tools)
    $adb = Join-Path $kok 'platform-tools\adb.exe'
    if (-not (Test-Path $adb)) {
        Yaz 'Android araçları indiriliyor (yalnız ilk sefer, yaklaşık 7 MB)...'
        $zip = Join-Path $env:TEMP 'jb-platform-tools.zip'
        Invoke-WebRequest -UseBasicParsing 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip' -OutFile $zip
        ArsivAc $zip $kok
        Remove-Item $zip -Force -ErrorAction SilentlyContinue
        if (-not (Test-Path $adb)) { throw 'Android araçları açılamadı.' }
        Yaz 'Android araçları hazır.' 'Green'
    }

    # 3) Köprünün güncel hali (alınamazsa kayıtlı olan çalışır)
    $kopru = Join-Path $kok 'kopru.js'
    try {
        $yeni = Join-Path $kok 'kopru.js.yeni'
        Invoke-WebRequest -UseBasicParsing ($site + '/terminal-koprusu/kopru.js?t=' + (Get-Date -Format 'yyyyMMddHHmm')) -OutFile $yeni -TimeoutSec 20
        if ((Get-Item $yeni).Length -gt 5000 -and (Select-String -LiteralPath $yeni -Pattern 'JB_KOPRU_PORT' -Quiet)) { Move-Item $yeni $kopru -Force }
        else { Remove-Item $yeni -Force }
    } catch { Yaz 'Güncelleme alınamadı, kayıtlı köprü kullanılacak.' 'Yellow' }
    if (-not (Test-Path $kopru)) { throw 'Köprü indirilemedi. İnternet bağlantısına bakıp tekrar dene.' }

    # 4) Kendini kalıcı yere kopyala, açılışta ve masaüstünde kısayol
    $kalici = Join-Path $kok 'Jet-Barkod-Kopru-Windows.bat'
    if ($env:JBK_BAT -and ($env:JBK_BAT -ne $kalici)) { Copy-Item -LiteralPath $env:JBK_BAT -Destination $kalici -Force }
    # İnternetten inme işareti kalırsa her açılışta Windows uyarısı çıkar
    Unblock-File -LiteralPath $kalici -ErrorAction SilentlyContinue
    $kabuk = New-Object -ComObject WScript.Shell
    $acilis = Join-Path ([Environment]::GetFolderPath('Startup')) 'Jet Barkod Terminal Köprüsü.lnk'
    $yeniKurulum = -not (Test-Path $acilis)
    $k = $kabuk.CreateShortcut($acilis)
    $k.TargetPath = $kalici; $k.WorkingDirectory = $kok; $k.WindowStyle = 7
    $k.Description = 'Jet Barkod Terminal Köprüsü'; $k.Save()
    $masa = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Jet Barkod Köprüsü.lnk'
    $k = $kabuk.CreateShortcut($masa)
    $k.TargetPath = $kalici; $k.WorkingDirectory = $kok; $k.WindowStyle = 7
    $k.Description = 'Jet Barkod Terminal Köprüsü'; $k.Save()
    if ($yeniKurulum) { Yaz 'Kuruldu. Bilgisayar her açıldığında köprü kendiliğinden başlayacak.' 'Green' }

    # 5) Çalıştır; kapanırsa 5 sn sonra yeniden başlar
    $env:ADB = $adb
    Write-Host ''
    Yaz 'Bu pencere açık kaldıkça köprü çalışır. Simge durumunda bırakabilirsin.' 'Cyan'
    Write-Host ''
    Set-Location $kok
    while ($true) {
        & $node $kopru
        if (CalisiyorMu) { Yaz 'Başka bir köprü çalışıyor, bu pencere kapanıyor.' 'Yellow'; Start-Sleep -Seconds 4; break }
        Yaz 'Köprü durdu, 5 saniye sonra yeniden başlıyor...' 'Yellow'
        Start-Sleep -Seconds 5
    }
} catch {
    Write-Host ''
    Yaz ('Sorun: ' + $_.Exception.Message) 'Red'
    Write-Host ''
    Read-Host '  Kapatmak için Enter'
}
