// Windows native Z-order window layer enumerator and hybrid Computer-Use action executor.
// Embedded into desktop.js's STA PowerShell helper so no external native binary or npm addon is needed.
//
// Provides:
// 1. Capture-WindowLayers: EnumWindows top-to-bottom Z-order with DWM cloaking/extended bounds,
//    PID, process name, executable path, and window title.
// 2. Execute-ComputerUse: Hybrid Tier-1 (UI Automation / Office COM) + Tier-2 (verified SendInput
//    mouse click/double-click/right-click/drag/scroll & Unicode keyboard / hotkey injection).
export const WINDOWS_LAYERS_AND_CU_HELPER = String.raw`
Add-Type -Namespace Zhidian -Name LayerNative -MemberDefinition @'
public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
[StructLayout(LayoutKind.Sequential)]
public struct RectL { public int Left; public int Top; public int Right; public int Bottom; }

[StructLayout(LayoutKind.Sequential)]
public struct MOUSEINPUT {
  public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
}
[StructLayout(LayoutKind.Sequential)]
public struct KEYBDINPUT {
  public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
}
[StructLayout(LayoutKind.Sequential)]
public struct HARDWAREINPUT {
  public uint uMsg; public ushort wParamL; public ushort wParamH;
}
[StructLayout(LayoutKind.Explicit)]
public struct InputUnion {
  [FieldOffset(0)] public MOUSEINPUT mi;
  [FieldOffset(0)] public KEYBDINPUT ki;
  [FieldOffset(0)] public HARDWAREINPUT hi;
}
[StructLayout(LayoutKind.Sequential)]
public struct INPUT {
  public uint type;
  public InputUnion U;
}

[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RectL rect);
[DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
[DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
[DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
[DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RectL pvAttribute, int cbAttribute);

public static int GetCloaked(IntPtr hwnd) {
  int cloaked = 0;
  try { DwmGetWindowAttribute(hwnd, 14, out cloaked, 4); } catch {}
  return cloaked;
}
public static bool GetVisibleBounds(IntPtr hwnd, out RectL rect) {
  rect = new RectL();
  try {
    if (DwmGetWindowAttribute(hwnd, 9, out rect, Marshal.SizeOf(typeof(RectL))) == 0 && rect.Right > rect.Left && rect.Bottom > rect.Top) return true;
  } catch {}
  return GetWindowRect(hwnd, out rect);
}
public static void MouseEvent(uint flags, uint mouseData) {
  INPUT[] arr = new INPUT[1];
  arr[0].type = 0;
  arr[0].U.mi.dwFlags = flags;
  arr[0].U.mi.mouseData = mouseData;
  SendInput(1, arr, Marshal.SizeOf(typeof(INPUT)));
}
public static void KeyVk(ushort vk, bool keyUp) {
  INPUT[] arr = new INPUT[1];
  arr[0].type = 1;
  arr[0].U.ki.wVk = vk;
  arr[0].U.ki.dwFlags = keyUp ? 2u : 0u;
  SendInput(1, arr, Marshal.SizeOf(typeof(INPUT)));
}
public static void TypeUnicode(string text) {
  if (string.IsNullOrEmpty(text)) return;
  foreach (char ch in text) {
    INPUT[] arr = new INPUT[2];
    arr[0].type = 1; arr[0].U.ki.wScan = (ushort)ch; arr[0].U.ki.dwFlags = 4u;
    arr[1].type = 1; arr[1].U.ki.wScan = (ushort)ch; arr[1].U.ki.dwFlags = 6u;
    SendInput(2, arr, Marshal.SizeOf(typeof(INPUT)));
  }
}
'@

function Capture-WindowLayers($excludePid = 0) {
  try { [void][Zhidian.ContextNative]::SetThreadDpiAwarenessContext([IntPtr](-4)) } catch {}
  $list = New-Object System.Collections.ArrayList
  $cb = [Zhidian.LayerNative+EnumWindowsProc]{
    param([IntPtr]$h, [IntPtr]$lp)
    if ($list.Count -ge 120) { return $false }
    try {
      if (-not [Zhidian.LayerNative]::IsWindowVisible($h)) { return $true }
      $minimized = [Zhidian.LayerNative]::IsIconic($h)
      if ($minimized) { return $true }
      $cloaked = ([Zhidian.LayerNative]::GetCloaked($h) -ne 0)
      if ($cloaked) { return $true }
      $ownerPid = Window-Owner $h
      if ($ownerPid -eq 0 -or ($excludePid -gt 0 -and $ownerPid -eq [uint32]$excludePid)) { return $true }
      $r = New-Object Zhidian.LayerNative+RectL
      if (-not [Zhidian.LayerNative]::GetVisibleBounds($h, [ref]$r)) { return $true }
      $w = $r.Right - $r.Left
      $hh = $r.Bottom - $r.Top
      if ($w -lt 16 -or $hh -lt 16) { return $true }
      $cls = Get-WindowClass $h
      $title = Window-Title $h
      $proc = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
      $app = if ($proc) { [string]$proc.ProcessName } else { '' }
      $exePath = ''
      try { if ($proc) { $exePath = [string]$proc.MainModule.FileName } } catch {}
      $stamp = Process-Stamp $ownerPid
      [void]$list.Add(@{
        hwnd = $h.ToInt64().ToString()
        windowId = $h.ToInt64().ToString()
        pid = [int]$ownerPid
        app = $app
        title = $title
        exePath = $exePath
        className = $cls
        visible = $true
        minimized = $false
        cloaked = $false
        bounds = @{ x = $r.Left; y = $r.Top; w = $w; h = $hh }
        _processStamp = $stamp
      })
    } catch {}
    return $true
  }
  [void][Zhidian.LayerNative]::EnumWindows($cb, [IntPtr]::Zero)
  @($list.ToArray())
}

function Parse-Vk($name) {
  $u = ([string]$name).Trim().ToUpperInvariant()
  switch ($u) {
    'CTRL' { return 0x11 }; 'CONTROL' { return 0x11 }
    'ALT' { return 0x12 }; 'SHIFT' { return 0x10 }
    'WIN' { return 0x5B }; 'META' { return 0x5B }
    'ENTER' { return 0x0D }; 'RETURN' { return 0x0D }
    'ESC' { return 0x1B }; 'ESCAPE' { return 0x1B }
    'TAB' { return 0x09 }; 'SPACE' { return 0x20 }
    'BACKSPACE' { return 0x08 }; 'DELETE' { return 0x2E }; 'DEL' { return 0x2E }
    'UP' { return 0x26 }; 'DOWN' { return 0x28 }; 'LEFT' { return 0x25 }; 'RIGHT' { return 0x27 }
    'HOME' { return 0x24 }; 'END' { return 0x23 }; 'PAGEUP' { return 0x21 }; 'PAGEDOWN' { return 0x22 }
    default {
      if ($u -match '^[A-Z0-9]$') { return [int][char]$u[0] }
      if ($u -match '^F([1-9]|1[0-2])$') { return 0x6F + [int]$Matches[1] }
      return 0
    }
  }
}

function Execute-ComputerUse($request) {
  try { [void][Zhidian.ContextNative]::SetThreadDpiAwarenessContext([IntPtr](-4)) } catch {}
  $target = $request.target
  $hwnd = [IntPtr][long]$target.windowId
  if (-not [Zhidian.ContextNative]::IsWindow($hwnd)) { throw '目标进程窗口已关闭，无法执行交互' }
  if (-not [Zhidian.LayerNative]::IsWindowVisible($hwnd) -or [Zhidian.LayerNative]::IsIconic($hwnd) -or ([Zhidian.LayerNative]::GetCloaked($hwnd) -ne 0)) {
    throw '目标进程窗口已最小化、隐藏或位于其他虚拟桌面，已中止交互'
  }
  $ownerPid = Window-Owner $hwnd
  if ($target.pid -and $ownerPid -ne [uint32]$target.pid) { throw '目标窗口所属进程已变更，已中止交互' }
  if ($target.processStamp) {
    $curStamp = Process-Stamp $ownerPid
    if (-not $curStamp -or $curStamp -cne [string]$target.processStamp) {
      throw '目标进程实例已变化或 PID 被复用，已中止交互'
    }
  }
  $winRect = New-Object Zhidian.LayerNative+RectL
  if (-not [Zhidian.LayerNative]::GetVisibleBounds($hwnd, [ref]$winRect)) { throw '无法读取目标窗口坐标' }

  $cmd = $request.command
  $kind = [string]$cmd.kind
  if ($kind -in @('uia_invoke', 'uia_focus', 'uia_setvalue', 'uia_scroll')) {
    $rid = [string]$cmd.runtimeId
    if ([string]::IsNullOrWhiteSpace($rid)) { throw '缺少目标 UIA 控件 runtimeId，无法执行 UIA 交互' }
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    $el = Walk-Controls $root $rid
    if (-not ($el -is [System.Windows.Automation.AutomationElement])) { throw '目标 UIA 控件已变化或不可访问，将回退或中止' }
    if ($kind -eq 'uia_invoke') { $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); return @{ ok = $true; engine = 'uia'; message = '已通过 UIA 触发目标控件' } }
    if ($kind -eq 'uia_focus') { $el.SetFocus(); return @{ ok = $true; engine = 'uia'; message = '已通过 UIA 聚焦目标控件' } }
    if ($kind -eq 'uia_setvalue') { $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue([string]$cmd.text); return @{ ok = $true; engine = 'uia'; message = '已通过 UIA 填入内容' } }
    if ($kind -eq 'uia_scroll') {
      $v = [System.Windows.Automation.ScrollAmount]::NoAmount
      if ($cmd.direction -eq 'up') { $v = [System.Windows.Automation.ScrollAmount]::SmallDecrement }
      elseif ($cmd.direction -eq 'down') { $v = [System.Windows.Automation.ScrollAmount]::SmallIncrement }
      $el.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern).Scroll([System.Windows.Automation.ScrollAmount]::NoAmount, $v)
      return @{ ok = $true; engine = 'uia'; message = '已通过 UIA 滚动控件' }
    }
  }

  # Tier-2 SendInput interaction: activate verified window, confirm foreground ownership, and enforce coordinate bounds inside target window.
  [void][Zhidian.LayerNative]::BringWindowToTop($hwnd)
  [void][Zhidian.LayerNative]::SetForegroundWindow($hwnd)
  Start-Sleep -Milliseconds 60
  $fg = [Zhidian.LayerNative]::GetForegroundWindow()
  $fgRoot = if ($fg -ne [IntPtr]::Zero) { [Zhidian.LayerNative]::GetAncestor($fg, 2) } else { [IntPtr]::Zero }
  $hwndRoot = [Zhidian.LayerNative]::GetAncestor($hwnd, 2)
  $isFront = ($fg -eq $hwnd -or $fgRoot -eq $hwnd -or ($hwndRoot -ne [IntPtr]::Zero -and ($fg -eq $hwndRoot -or $fgRoot -eq $hwndRoot)))
  if (-not $isFront) {
    $curTid = [Zhidian.LayerNative]::GetCurrentThreadId()
    $dummyPid = [uint32]0
    $fgTid = if ($fg -ne [IntPtr]::Zero) { [Zhidian.LayerNative]::GetWindowThreadProcessId($fg, [ref]$dummyPid) } else { [uint32]0 }
    $targetTid = [Zhidian.LayerNative]::GetWindowThreadProcessId($hwnd, [ref]$dummyPid)
    $attachedFg = $false
    $attachedTarget = $false
    try {
      if ($fgTid -ne 0 -and $fgTid -ne $curTid) {
        $attachedFg = [Zhidian.LayerNative]::AttachThreadInput($curTid, $fgTid, $true)
      }
      if ($targetTid -ne 0 -and $targetTid -ne $curTid -and $targetTid -ne $fgTid) {
        $attachedTarget = [Zhidian.LayerNative]::AttachThreadInput($curTid, $targetTid, $true)
      }
      [void][Zhidian.LayerNative]::ShowWindow($hwnd, 5)
      [void][Zhidian.LayerNative]::BringWindowToTop($hwnd)
      [void][Zhidian.LayerNative]::SetForegroundWindow($hwnd)
    } finally {
      if ($attachedTarget) { try { [void][Zhidian.LayerNative]::AttachThreadInput($curTid, $targetTid, $false) } catch {} }
      if ($attachedFg) { try { [void][Zhidian.LayerNative]::AttachThreadInput($curTid, $fgTid, $false) } catch {} }
    }
    Start-Sleep -Milliseconds 60
    $fg = [Zhidian.LayerNative]::GetForegroundWindow()
    $fgRoot = if ($fg -ne [IntPtr]::Zero) { [Zhidian.LayerNative]::GetAncestor($fg, 2) } else { [IntPtr]::Zero }
    $hwndRoot = [Zhidian.LayerNative]::GetAncestor($hwnd, 2)
    $isFront = ($fg -eq $hwnd -or $fgRoot -eq $hwnd -or ($hwndRoot -ne [IntPtr]::Zero -and ($fg -eq $hwndRoot -or $fgRoot -eq $hwndRoot)))
  }
  if (-not $isFront) {
    throw '目标窗口未能切换到前台（可能被提权窗口或系统弹窗遮挡），出于安全原因已拒绝发送输入'
  }
  if ($kind -in @('mouse_click', 'mouse_double_click', 'mouse_right_click', 'mouse_scroll', 'mouse_drag')) {
    $x = [int]$cmd.x
    $y = [int]$cmd.y
    if ($x -lt $winRect.Left -or $x -gt $winRect.Right -or $y -lt $winRect.Top -or $y -gt $winRect.Bottom) {
      throw '目标坐标超出该进程窗口范围，出于安全原因已拒绝点击'
    }
    if ($kind -eq 'mouse_drag') {
      $tx = [int]$cmd.toX; $ty = [int]$cmd.toY
      if ($tx -lt $winRect.Left -or $tx -gt $winRect.Right -or $ty -lt $winRect.Top -or $ty -gt $winRect.Bottom) {
        throw '拖拽终点坐标超出该进程窗口范围，出于安全原因已拒绝拖拽'
      }
      [void][Zhidian.LayerNative]::SetCursorPos($x, $y)
      Start-Sleep -Milliseconds 25
      [Zhidian.LayerNative]::MouseEvent(0x0002, 0)
      try {
        for ($s = 1; $s -le 8; $s++) {
          $ix = [int]($x + ($tx - $x) * $s / 8.0)
          $iy = [int]($y + ($ty - $y) * $s / 8.0)
          [void][Zhidian.LayerNative]::SetCursorPos($ix, $iy)
          Start-Sleep -Milliseconds 15
        }
      } finally {
        [Zhidian.LayerNative]::MouseEvent(0x0004, 0)
      }
      return @{ ok = $true; engine = 'sendinput'; message = "已拖拽 ($x,$y) → ($tx,$ty)" }
    }
    [void][Zhidian.LayerNative]::SetCursorPos($x, $y)
    Start-Sleep -Milliseconds 25
    if ($kind -eq 'mouse_click') {
      [Zhidian.LayerNative]::MouseEvent(0x0002, 0); Start-Sleep -Milliseconds 20; [Zhidian.LayerNative]::MouseEvent(0x0004, 0)
      return @{ ok = $true; engine = 'sendinput'; message = "已点击 ($x, $y)" }
    }
    if ($kind -eq 'mouse_double_click') {
      [Zhidian.LayerNative]::MouseEvent(0x0002, 0); [Zhidian.LayerNative]::MouseEvent(0x0004, 0); Start-Sleep -Milliseconds 60
      [Zhidian.LayerNative]::MouseEvent(0x0002, 0); [Zhidian.LayerNative]::MouseEvent(0x0004, 0)
      return @{ ok = $true; engine = 'sendinput'; message = "已双击 ($x, $y)" }
    }
    if ($kind -eq 'mouse_right_click') {
      [Zhidian.LayerNative]::MouseEvent(0x0008, 0); Start-Sleep -Milliseconds 20; [Zhidian.LayerNative]::MouseEvent(0x0010, 0)
      return @{ ok = $true; engine = 'sendinput'; message = "已右键点击 ($x, $y)" }
    }
    if ($kind -eq 'mouse_scroll') {
      $delta = if ($cmd.delta) { [int]$cmd.delta } else { -360 }
      [Zhidian.LayerNative]::MouseEvent(0x0800, [uint32]([BitConverter]::ToUInt32([BitConverter]::GetBytes($delta), 0)))
      return @{ ok = $true; engine = 'sendinput'; message = "已在 ($x, $y) 滚动滚轮 ($delta)" }
    }
  }
  if ($kind -eq 'key_type') {
    $txt = [string]$cmd.text
    if ($txt.Length -gt 2000) { throw '输入文字超过 2000 字符上限' }
    [Zhidian.LayerNative]::TypeUnicode($txt)
    return @{ ok = $true; engine = 'sendinput'; message = "已向目标进程键入 $($txt.Length) 个字符" }
  }
  if ($kind -eq 'key_hotkey') {
    $parts = @(([string]$cmd.keys).Split('+') | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
    if ($parts.Count -eq 0) { throw '缺少有效的快捷键组合' }
    $vks = @()
    foreach ($p in $parts) { $vk = Parse-Vk $p; if ($vk -eq 0) { throw "不支持的按键：$p" }; $vks += [ushort]$vk }
    $pressed = New-Object System.Collections.Generic.List[uint16]
    try {
      foreach ($vk in $vks) {
        [Zhidian.LayerNative]::KeyVk($vk, $false)
        [void]$pressed.Add($vk)
        Start-Sleep -Milliseconds 15
      }
    } finally {
      for ($i = $pressed.Count - 1; $i -ge 0; $i--) {
        try { [Zhidian.LayerNative]::KeyVk($pressed[$i], $true) } catch {}
        Start-Sleep -Milliseconds 15
      }
    }
    return @{ ok = $true; engine = 'sendinput'; message = "已发送快捷键 $($cmd.keys)" }
  }
  throw "不支持的 Computer Use 动作：$kind"
}
`;
