$ErrorActionPreference = "Stop"

$modelPath = Join-Path $PSScriptRoot "models\Qwen3-1.7B-Q4_K_M.gguf"
$modelfilePath = Join-Path $PSScriptRoot "Modelfile"
$ollama = Get-Command "ollama" -ErrorAction SilentlyContinue

if (-not $ollama) {
    throw "Ollama is not installed or is not on PATH. Install it from https://ollama.com/download, then reopen PowerShell."
}
if (-not (Test-Path -LiteralPath $modelPath -PathType Leaf)) {
    throw "Qwen GGUF model was not found at $modelPath."
}
if (-not (Test-Path -LiteralPath $modelfilePath -PathType Leaf)) {
    throw "Ollama Modelfile was not found at $modelfilePath."
}

$stream = [System.IO.File]::OpenRead($modelPath)
try {
    $magic = New-Object byte[] 4
    [void]$stream.Read($magic, 0, $magic.Length)
    if ([System.Text.Encoding]::ASCII.GetString($magic) -ne "GGUF") {
        throw "The local Qwen model does not have a valid GGUF header."
    }
} finally {
    $stream.Dispose()
}

Push-Location $PSScriptRoot
try {
    & $ollama.Source create qwen3-luna -f $modelfilePath
    if ($LASTEXITCODE -ne 0) {
        throw "Ollama failed to create qwen3-luna (exit code $LASTEXITCODE)."
    }

    & $ollama.Source show qwen3-luna
    if ($LASTEXITCODE -ne 0) {
        throw "Ollama created the model but could not verify it with 'ollama show'."
    }
} finally {
    Pop-Location
}
