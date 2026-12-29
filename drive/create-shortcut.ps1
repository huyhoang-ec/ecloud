# Creates the "ecloud" shortcut on the Desktop. Run again after moving the project folder.
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'ecloud.lnk'))
$link.TargetPath = Join-Path $PSScriptRoot 'ecloud-drive.cmd'
$link.WorkingDirectory = $PSScriptRoot
$link.IconLocation = Join-Path $PSScriptRoot 'ecloud.ico'
$link.Save()
Write-Host "Created: $($link.FullName)"
