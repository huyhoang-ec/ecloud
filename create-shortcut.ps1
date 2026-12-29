# Creates the "ecloud" shortcut on the Desktop. Run again after moving the project folder.
$path = Join-Path ([Environment]::GetFolderPath('Desktop')) 'ecloud.lnk'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
$link.TargetPath = Join-Path $PSScriptRoot 'ecloud.cmd'
$link.WorkingDirectory = $PSScriptRoot
$link.IconLocation = Join-Path $PSScriptRoot 'icon.ico'
$link.Save()

# Tell Explorer to redraw the icon now. It remembers icons by file name, so rename icon.ico when the picture changes.
Add-Type -Namespace Win -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int id, uint flags, IntPtr a, IntPtr b);'
[Win.Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
Write-Host "Created: $path"
