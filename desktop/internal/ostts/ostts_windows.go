//go:build windows

package ostts

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"unicode/utf16"
)

func resolvePowerShellPath() (string, error) {
	if p, err := exec.LookPath("powershell.exe"); err == nil && p != "" {
		return p, nil
	}
	sysRoot := os.Getenv("SystemRoot")
	if sysRoot == "" {
		sysRoot = `C:\Windows`
	}
	candidate := filepath.Join(sysRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
		return candidate, nil
	}
	return "", ErrUnsupported
}

// Supported reports whether native OS TTS synthesis is available on Windows.
func Supported() bool {
	_, err := resolvePowerShellPath()
	return err == nil
}

func encodePowerShellScript(script string) string {
	u16 := utf16.Encode([]rune(script))
	buf := make([]byte, len(u16)*2)
	for i, code := range u16 {
		binary.LittleEndian.PutUint16(buf[i*2:i*2+2], code)
	}
	return base64.StdEncoding.EncodeToString(buf)
}

const winListVoicesScript = `
$ErrorActionPreference = 'Stop'
$outPath = $env:DKST_TTS_OUT
$items = @()
$seen = @{}

function Add-VoiceItem($id, $name, $lang, $quality, $provider) {
  if ([string]::IsNullOrWhiteSpace($id)) { return }
  if ($script:seen.ContainsKey($id)) { return }
  $script:seen[$id] = $true
  $script:items += [pscustomobject]@{
    id       = [string]$id
    name     = if ([string]::IsNullOrWhiteSpace($name)) { [string]$id } else { [string]$name }
    lang     = [string]$lang
    quality  = [string]$quality
    provider = [bool]$provider
  }
}

# 1. WinRT Windows.Media.SpeechSynthesis (OneCore / Natural voices on Windows 10/11)
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
  foreach ($v in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) {
    $id = [string]$v.Id
    $name = [string]$v.DisplayName
    $lang = [string]$v.Language
    $isProvider = -not ($id -like '*Microsoft*' -or $name -like 'Microsoft *')
    $quality = if ($name -like '*Natural*' -or $name -like '*Online*') { 'premium' } else { 'enhanced' }
    Add-VoiceItem $id $name $lang $quality $isProvider
  }
} catch {}

# 2. .NET System.Speech (Desktop SAPI voices)
try {
  Add-Type -AssemblyName System.Speech
  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
  try {
    foreach ($iv in $synth.GetInstalledVoices()) {
      if (-not $iv.Enabled) { continue }
      $vi = $iv.VoiceInfo
      $id = [string]$vi.Name
      $lang = if ($vi.Culture) { [string]$vi.Culture.Name } else { '' }
      $isProvider = -not ($id -like 'Microsoft *')
      Add-VoiceItem $id $id $lang 'default' $isProvider
    }
  } finally {
    $synth.Dispose()
  }
} catch {}

# 3. Native COM SAPI.SpVoice (works on all Windows versions without extra assemblies)
try {
  $sp = New-Object -ComObject SAPI.SpVoice
  foreach ($tok in $sp.GetVoices()) {
    $desc = ''
    try { $desc = [string]$tok.GetDescription() } catch {}
    $id = if (-not [string]::IsNullOrWhiteSpace($desc)) { $desc } else { [string]$tok.Id }
    $lang = ''
    try {
      $lcidHex = ([string]$tok.GetAttribute('Language')).Split(';')[0].Trim()
      if ($lcidHex) {
        $lcid = [Convert]::ToInt32($lcidHex, 16)
        $lang = [System.Globalization.CultureInfo]::GetCultureInfo($lcid).Name
      }
    } catch {}
    $isProvider = -not ($desc -like 'Microsoft *')
    Add-VoiceItem $id $desc $lang 'default' $isProvider
  }
} catch {}

$json = if ($items.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject $items -Compress -Depth 4 }
if ([string]::IsNullOrWhiteSpace($json)) { $json = '[]' }
$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($outPath, $json, $utf8)
`

const winSynthScript = `
$ErrorActionPreference = 'Stop'
$text = $env:DKST_TTS_TEXT
$voiceId = $env:DKST_TTS_VOICE
$lang = $env:DKST_TTS_LANG
$outPath = $env:DKST_TTS_OUT
$rate = [double]$env:DKST_TTS_RATE
$pitch = [double]$env:DKST_TTS_PITCH
$volume = [double]$env:DKST_TTS_VOLUME

if ([string]::IsNullOrWhiteSpace($text)) { throw 'text is required' }
if ($rate -le 0) { $rate = 1.0 }
if ($pitch -le 0) { $pitch = 1.0 }
if ($volume -lt 0 -or $volume -gt 1.0) { $volume = 1.0 }

$synthesized = $false

# 1. Try WinRT SpeechSynthesizer (OneCore / Natural voices)
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + "`1" + `'
  })[0]

  $synth = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::new()
  try {
    $allVoices = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices
    $chosen = $null
    if (-not [string]::IsNullOrWhiteSpace($voiceId)) {
      $chosen = $allVoices | Where-Object { $_.Id -eq $voiceId -or $_.DisplayName -eq $voiceId } | Select-Object -First 1
    }
    if ($null -eq $chosen -and -not [string]::IsNullOrWhiteSpace($lang)) {
      $prefix = ($lang -split '[-_]')[0].ToLowerInvariant()
      $chosen = $allVoices | Where-Object { $_.Language.ToLowerInvariant().StartsWith($prefix) } | Select-Object -First 1
    }
    if ($null -ne $chosen -or [string]::IsNullOrWhiteSpace($voiceId)) {
      if ($null -ne $chosen) { $synth.Voice = $chosen }
      try { $synth.Options.SpeakingRate = [Math]::Max(0.5, [Math]::Min(2.0, $rate)) } catch {}
      try { $synth.Options.AudioPitch = [Math]::Max(0.5, [Math]::Min(2.0, $pitch)) } catch {}
      try { $synth.Options.AudioVolume = [Math]::Max(0.0, [Math]::Min(1.0, $volume)) } catch {}

      $op = $synth.SynthesizeTextToStreamAsync($text)
      $task = $asTaskGeneric.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null, @($op))
      $task.Wait()
      $winrtStream = $task.Result
      try {
        $netStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($winrtStream)
        $fs = [System.IO.File]::Create($outPath)
        try {
          $netStream.CopyTo($fs)
        } finally {
          $fs.Dispose()
          $netStream.Dispose()
        }
      } finally {
        $winrtStream.Dispose()
      }
      $synthesized = $true
    }
  } finally {
    $synth.Dispose()
  }
} catch {
  $synthesized = $false
}

# 2. Fallback to .NET System.Speech
if (-not $synthesized) {
  try {
    Add-Type -AssemblyName System.Speech
    $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
    try {
      if (-not [string]::IsNullOrWhiteSpace($voiceId)) {
        try { $synth.SelectVoice($voiceId) } catch {}
      } elseif (-not [string]::IsNullOrWhiteSpace($lang)) {
        try {
          $ci = [System.Globalization.CultureInfo]::new($lang)
          $synth.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::NotSet, [System.Speech.Synthesis.VoiceAge]::NotSet, 0, $ci)
        } catch {}
      }
      $sapiRate = if ($rate -le 1.0) { [int][Math]::Round(($rate - 1.0) * 10.0) } else { [int][Math]::Round(($rate - 1.0) * 6.0) }
      $synth.Rate = [Math]::Max(-10, [Math]::Min(10, $sapiRate))
      $synth.Volume = [int][Math]::Max(0, [Math]::Min(100, [Math]::Round($volume * 100.0)))
      $synth.SetOutputToWaveFile($outPath)
      $synth.Speak($text)
      $synthesized = $true
    } finally {
      $synth.SetOutputToNull()
      $synth.Dispose()
    }
  } catch {
    $synthesized = $false
  }
}

# 3. Final fallback to native COM SAPI.SpVoice + SAPI.SpFileStream
if (-not $synthesized) {
  $sp = New-Object -ComObject SAPI.SpVoice
  $stream = New-Object -ComObject SAPI.SpFileStream
  try {
    if (-not [string]::IsNullOrWhiteSpace($voiceId)) {
      foreach ($tok in $sp.GetVoices()) {
        if ($tok.GetDescription() -eq $voiceId -or $tok.Id -eq $voiceId) {
          $sp.Voice = $tok
          break
        }
      }
    }
    $sapiRate = if ($rate -le 1.0) { [int][Math]::Round(($rate - 1.0) * 10.0) } else { [int][Math]::Round(($rate - 1.0) * 6.0) }
    $sp.Rate = [Math]::Max(-10, [Math]::Min(10, $sapiRate))
    $sp.Volume = [int][Math]::Max(0, [Math]::Min(100, [Math]::Round($volume * 100.0)))
    $stream.Open($outPath, 3, $false)
    $sp.AudioOutputStream = $stream
    $null = $sp.Speak($text, 0)
  } finally {
    try { $stream.Close() } catch {}
  }
}
`

func hiddenCommand(ctx context.Context, name string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd
}

// ListVoices returns installed Windows OneCore / SAPI speech voices.
func ListVoices() ([]Voice, error) {
	psPath, err := resolvePowerShellPath()
	if err != nil {
		return nil, ErrUnsupported
	}

	tmpDir, err := os.MkdirTemp("", "dkst-ostts-voices-*")
	if err != nil {
		return nil, fmt.Errorf("create temp dir: %w", err)
	}
	defer os.RemoveAll(tmpDir)
	jsonPath := filepath.Join(tmpDir, "voices.json")

	cmd := hiddenCommand(
		context.Background(),
		psPath,
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy", "Bypass",
		"-EncodedCommand", encodePowerShellScript(winListVoicesScript),
	)
	cmd.Env = append(os.Environ(), "DKST_TTS_OUT="+jsonPath)

	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		errMsg := strings.TrimSpace(stderr.String())
		if errMsg != "" {
			return nil, fmt.Errorf("windows voice query failed: %s", errMsg)
		}
		return nil, fmt.Errorf("windows voice query failed: %w", err)
	}

	rawBytes, err := os.ReadFile(jsonPath)
	if err != nil {
		return nil, fmt.Errorf("read voices json: %w", err)
	}
	raw := strings.TrimSpace(strings.TrimPrefix(string(rawBytes), "\xef\xbb\xbf"))
	if raw == "" || raw == "null" {
		return []Voice{}, nil
	}

	var voices []Voice
	if err := json.Unmarshal([]byte(raw), &voices); err != nil {
		var single Voice
		if err2 := json.Unmarshal([]byte(raw), &single); err2 == nil && single.ID != "" {
			voices = []Voice{single}
		} else {
			return nil, err
		}
	}

	sort.SliceStable(voices, func(i, j int) bool {
		vi, vj := voices[i], voices[j]
		koI := strings.HasPrefix(strings.ToLower(vi.Lang), "ko")
		koJ := strings.HasPrefix(strings.ToLower(vj.Lang), "ko")
		if koI != koJ {
			return koI
		}
		if vi.Provider != vj.Provider {
			return vi.Provider
		}
		return strings.ToLower(vi.Name) < strings.ToLower(vj.Name)
	})
	return voices, nil
}

// SynthesizeWAV synthesizes uncompressed native-rate 16-bit PCM WAV audio on Windows.
func SynthesizeWAV(ctx context.Context, text string, opts SpeakOptions) ([]byte, error) {
	opts.Quality = QualityLossless
	audio, err := SynthesizeAudio(ctx, text, opts)
	if err != nil {
		return nil, err
	}
	return audio.Data, nil
}

// SynthesizeAudio synthesizes speech via Windows WinRT/SAPI, trims excessive silence,
// and optionally compresses to AAC M4A if `ffmpeg` is available in PATH (falling back to WAV).
func SynthesizeAudio(ctx context.Context, text string, opts SpeakOptions) (SynthesizedAudio, error) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return SynthesizedAudio{}, errors.New("text is required")
	}
	if err := ctx.Err(); err != nil {
		return SynthesizedAudio{}, err
	}
	psPath, err := resolvePowerShellPath()
	if err != nil {
		return SynthesizedAudio{}, ErrUnsupported
	}

	tmpDir, err := os.MkdirTemp("", "dkst-ostts-*")
	if err != nil {
		return SynthesizedAudio{}, fmt.Errorf("create temp dir: %w", err)
	}
	defer os.RemoveAll(tmpDir)

	wavPath := filepath.Join(tmpDir, "speech.wav")

	rate := opts.Rate
	if rate <= 0 {
		rate = 1.0
	}
	pitch := opts.Pitch
	if pitch <= 0 {
		pitch = 1.0
	}
	volume := opts.Volume
	if volume <= 0 || volume > 1.0 {
		volume = 1.0
	}

	cmd := hiddenCommand(
		ctx,
		psPath,
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy", "Bypass",
		"-EncodedCommand", encodePowerShellScript(winSynthScript),
	)
	cmd.Env = append(
		os.Environ(),
		"DKST_TTS_TEXT="+trimmed,
		"DKST_TTS_VOICE="+strings.TrimSpace(opts.VoiceID),
		"DKST_TTS_LANG="+strings.TrimSpace(opts.Lang),
		"DKST_TTS_OUT="+wavPath,
		"DKST_TTS_RATE="+strconv.FormatFloat(rate, 'f', 3, 64),
		"DKST_TTS_PITCH="+strconv.FormatFloat(pitch, 'f', 3, 64),
		"DKST_TTS_VOLUME="+strconv.FormatFloat(volume, 'f', 3, 64),
	)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return SynthesizedAudio{}, ctx.Err()
		}
		errMsg := strings.TrimSpace(stderr.String())
		if errMsg != "" {
			return SynthesizedAudio{}, fmt.Errorf("windows tts failed: %s", errMsg)
		}
		return SynthesizedAudio{}, fmt.Errorf("windows tts failed: %w", err)
	}

	rawWav, err := os.ReadFile(wavPath)
	if err != nil {
		return SynthesizedAudio{}, fmt.Errorf("read wav: %w", err)
	}
	if len(rawWav) <= 44 {
		return SynthesizedAudio{}, errors.New("synthesizer produced empty audio")
	}

	trimmedWav := TrimWAVSilence(rawWav, 15, 80, 250)
	quality := NormalizeQuality(opts.Quality)
	if quality == QualityLossless {
		return SynthesizedAudio{
			Data:        trimmedWav,
			ContentType: "audio/wav",
		}, nil
	}

	// Optional AAC M4A compression via ffmpeg when installed; otherwise serve trimmed WAV seamlessly.
	if ffmpegPath, err := exec.LookPath("ffmpeg"); err == nil {
		if writeErr := os.WriteFile(wavPath, trimmedWav, 0o600); writeErr == nil {
			bitrate := "64k"
			switch quality {
			case QualityLow:
				bitrate = "24k"
			case QualityMedium:
				bitrate = "48k"
			}
			m4aPath := filepath.Join(tmpDir, "speech.m4a")
			ffCmd := hiddenCommand(
				ctx,
				ffmpegPath,
				"-y",
				"-loglevel", "error",
				"-i", wavPath,
				"-c:a", "aac",
				"-b:a", bitrate,
				"-movflags", "+faststart",
				m4aPath,
			)
			if ffErr := ffCmd.Run(); ffErr == nil {
				if m4a, readErr := os.ReadFile(m4aPath); readErr == nil && len(m4a) > 100 {
					return SynthesizedAudio{
						Data:        m4a,
						ContentType: "audio/mp4",
					}, nil
				}
			}
		}
	}

	return SynthesizedAudio{
		Data:        trimmedWav,
		ContentType: "audio/wav",
	}, nil
}
