param(
    [Parameter(Mandatory)][string]$ExecutablePath,
    [ValidatePattern('^[a-fA-F0-9]{40}$')][string]$Thumbprint,
    [switch]$VerifyOnly,
    [switch]$ReadIntegrity,
    [switch]$RequireStandardIntegrity
)

$ErrorActionPreference = 'Stop'
$executable = Get-Item -LiteralPath $ExecutablePath

if ($ReadIntegrity -or $RequireStandardIntegrity) {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.Principal;

public static class WindowsExecutableIntegrity {
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetNamedSecurityInfo(string path, int objectType, int information,
        IntPtr owner, IntPtr group, IntPtr dacl, out IntPtr label, out IntPtr descriptor);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool GetAce(IntPtr acl, int index, out IntPtr ace);

    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr memory);

    public static int Read(string path) {
        const int FileObject = 1;
        const int LabelSecurityInformation = 0x10;
        const byte MandatoryLabelAce = 0x11;
        const int MediumIntegrity = 0x2000;
        IntPtr label, descriptor;
        int error = GetNamedSecurityInfo(path, FileObject, LabelSecurityInformation,
            IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out label, out descriptor);
        if (error != 0) throw new Win32Exception(error);
        try {
            if (label == IntPtr.Zero) return MediumIntegrity;
            int count = (ushort)Marshal.ReadInt16(label, 4);
            for (int index = 0; index < count; index++) {
                IntPtr ace;
                if (!GetAce(label, index, out ace)) throw new Win32Exception(Marshal.GetLastWin32Error());
                if (Marshal.ReadByte(ace) != MandatoryLabelAce) continue;
                string sid = new SecurityIdentifier(IntPtr.Add(ace, 8)).Value;
                return int.Parse(sid.Substring(sid.LastIndexOf('-') + 1));
            }
            return MediumIntegrity;
        } finally {
            LocalFree(descriptor);
        }
    }
}
'@
    $integrity = [WindowsExecutableIntegrity]::Read($executable.FullName)
    if ($ReadIntegrity) {
        Write-Output $integrity
        return
    }
    if ($integrity -lt 0x2000) {
        throw "$($executable.FullName) has a Low integrity label. Build from a regular PowerShell window and choose a normal user output directory."
    }
}

$sdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
<#
.SYNOPSIS
从 Windows SDK 中定位指定工具。
#>
function Get-SdkTool([string]$name) {
    $tool = Get-ChildItem -Path (Join-Path $sdk "*/x64/$name") -File |
        Sort-Object FullName -Descending | Select-Object -First 1
    if (!$tool) { throw "Windows SDK $name was not found." }
    return $tool.FullName
}

$mt = Get-SdkTool 'mt.exe'
$manifestPath = [IO.Path]::GetTempFileName()
try {
    & $mt -nologo "-inputresource:$($executable.FullName);#1" "-out:$manifestPath"
    if ($LASTEXITCODE -ne 0) { throw "Could not read manifest from $($executable.Name)." }
    $manifest = [xml](Get-Content -LiteralPath $manifestPath -Raw)
    $namespaces = [System.Xml.XmlNamespaceManager]::new($manifest.NameTable)
    $namespaces.AddNamespace('asm', 'urn:schemas-microsoft-com:asm.v1')
    $namespaces.AddNamespace('uac', 'urn:schemas-microsoft-com:asm.v3')
    $level = $manifest.SelectSingleNode('/asm:assembly/uac:trustInfo/uac:security/uac:requestedPrivileges/uac:requestedExecutionLevel', $namespaces)
    if (!$level -or $level.level -ne 'asInvoker' -or $level.uiAccess -ne 'false') {
        throw "$($executable.Name) must declare asInvoker with uiAccess=false."
    }
} finally {
    Remove-Item -LiteralPath $manifestPath
}

if ($Thumbprint) {
    if (!$VerifyOnly) {
        $signTool = Get-SdkTool 'signtool.exe'
        & $signTool sign /sha1 $Thumbprint /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $executable.FullName
        if ($LASTEXITCODE -ne 0) { throw "SignTool failed to sign $($executable.Name)." }
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $executable.FullName
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $Thumbprint -or !$signature.TimeStamperCertificate) {
        throw "Signature verification failed for $($executable.Name) ($($signature.Status))."
    }
}
