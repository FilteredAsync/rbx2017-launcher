'use strict';

// The one hidden PowerShell for what Electron cannot do in Windows itself:
// the game's window (embed.js) and looking into the game's process (guard.js).
// No files on disk: a short script on the command line, which gets the code as
// its first line. Window commands are answered at once by a thread of their own,
// also while the guard looks. Nothing newer than PowerShell 2.0 (Windows 7) in it.
//
//   const helper = require('./helper')();
//   helper.start()               -> { up: Promise(true | false), alive() }; starts it when it is not there (takes a second)
//   await helper.window('move 1234 0 0 800 600')   -> its answer's fields; throws the problem
//   await helper.guard('scan', state)  -> the lines, or null when it is gone. state: start()'s, so that a
//                                   helper that ended is not quietly replaced by a new one
//   helper.onFront = (front) => {}    the game and the launcher are in front, or no longer
//   helper.onStill = (ms) => {}       the game's window answered nothing for that long
//   helper.trim(pids)            it and those programs of ours give back memory they are not using
//   helper.stop(ms)              ends it, after ms without a new start()

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

// Lines in, after WINDOWS: "w <window command>", or for the guard "open <pid> <exe>", "scan",
// "sign <path>", "close", "add <C#, base64>". Lines out, fields separated by
// tabs: "w ok ..." or "w bad <problem>", "g <line>" and "g done", "f 1" and "f 0"
// (in front or not, whenever it changes), "s <milliseconds>" (onStill), "ready".
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$in = New-Object System.IO.StreamReader ([Console]::OpenStandardInput()), (New-Object System.Text.UTF8Encoding $false)
$new = @{}
if ($PSVersionTable.PSVersion.Major -lt 3) { $new.Language = 'CSharpVersion3' }
Add-Type @new -TypeDefinition ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($in.ReadLine())))
[GameWindow]::Listen($in)
$t = [char]9
while ($null -ne ($line = [GameWindow]::Next())) {
  $word, $rest = $line -split ' ', 2
  try {
    switch ($word) {
      'add' { Add-Type @new -TypeDefinition ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($rest))) }
      'open' { $which, $file = $rest -split ' ', 2; $problem = [GameGuard]::Open([uint32]$which, $file); if ($problem) { [GameWindow]::Say("g$($t)problem$t$problem") } }
      'scan' { foreach ($found in [GameGuard]::Scan()) { [GameWindow]::Say("g$t$found") } }
      'sign' { $s = Get-AuthenticodeSignature -FilePath ($rest -replace '([\[\]])', '${'`'}$1'); [GameWindow]::Say("g$($t)sign$t$($s.Status)$t$(if ($s.SignerCertificate) { $s.SignerCertificate.Subject })") }
      'close' { [GameGuard]::Close() }
    }
  } catch { [GameWindow]::Say("g$($t)problem$t$(($_.Exception.Message -replace '\s+', ' '))") }
  [GameWindow]::Say("g$($t)done")
}
`;

const WINDOWS = String.raw`
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class GameWindow {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  // 32-bit Windows has no ...LongPtrW: there these are the older ones.
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetLong64(IntPtr h, int i);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetLong64(IntPtr h, int i, IntPtr v);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetLong32(IntPtr h, int i);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongW")] static extern int SetLong32(IntPtr h, int i, int v);
  static IntPtr GetLong(IntPtr h, int i) { return IntPtr.Size == 8 ? GetLong64(h, i) : new IntPtr(GetLong32(h, i)); }
  static IntPtr SetLong(IntPtr h, int i, IntPtr v) { return IntPtr.Size == 8 ? SetLong64(h, i, v) : new IntPtr(SetLong32(h, i, unchecked((int)v.ToInt64()))); }
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetParent(IntPtr c, IntPtr p);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] static extern IntPtr SetFocus(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SetActiveWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, IntPtr l, uint how, uint ms, out IntPtr answer);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint t, ref GUITHREADINFO g);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClassW(ref WNDCLASS c);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(uint ex, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
  [DllImport("user32.dll")] static extern IntPtr DefWindowProcW(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern int GetMessageW(out MSG m, IntPtr h, uint a, uint b);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref MSG m);
  [DllImport("user32.dll")] static extern void PostQuitMessage(int code);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("psapi.dll")] static extern bool EmptyWorkingSet(IntPtr p);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO { public int cbSize, flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public RECT caretRect; }
  [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr h; public uint m; public IntPtr w, l; public uint time; public int x, y; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct WNDCLASS { public uint style; public Answerer proc; public int a, b; public IntPtr inst, icon, cursor, brush; public string menu, name; }
  public delegate IntPtr Answerer(IntPtr h, uint m, IntPtr w, IntPtr l);
  const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
  const long WS_CHILD = 0x40000000L, WS_POPUP = 0x80000000L, WS_CAPTION = 0xC00000L, WS_THICKFRAME = 0x40000L,
    WS_SYSMENU = 0x80000L, WS_MINIMIZEBOX = 0x20000L, WS_MAXIMIZEBOX = 0x10000L, WS_CLIPSIBLINGS = 0x4000000L;
  const long WS_EX_APPWINDOW = 0x40000L, WS_EX_WINDOWEDGE = 0x100L, WS_EX_CLIENTEDGE = 0x200L, WS_EX_DLGMODALFRAME = 0x1L, WS_EX_NOPARENTNOTIFY = 0x4L;
  const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_FRAMECHANGED = 0x20, SWP_SHOWWINDOW = 0x40;
  static long savedStyle, savedEx;

  // == Lines in and out ==

  static StreamReader input;
  static StreamWriter output;
  static Queue<string> jobs = new Queue<string>();
  static bool over;

  public static void Say(string line) { lock (output) output.Write(line + "\n"); }

  public static void Listen(StreamReader lines) {
    input = lines;
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
    output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    output.AutoFlush = true;
    Thread reader = new Thread(Read);
    reader.IsBackground = true;
    reader.Start();
    Say("ready");
  }

  static void Read() {
    string line;
    while ((line = input.ReadLine()) != null) {
      if (!line.StartsWith("w ")) { lock (jobs) { jobs.Enqueue(line); Monitor.Pulse(jobs); } continue; }
      try { Say("w\tok\t" + Do(line.Substring(2).Split(' '))); } catch (Exception e) { Say("w\tbad\t" + e.Message.Replace("\r", "").Replace("\n", " ")); }
    }
    lock (jobs) { over = true; Monitor.Pulse(jobs); }
  }

  // The guard's next command, or null when the launcher is gone.
  public static string Next() {
    lock (jobs) {
      while (jobs.Count == 0) { if (over) return null; Monitor.Wait(jobs); }
      return jobs.Dequeue();
    }
  }

  static string Do(string[] c) {
    IntPtr child = c.Length > 1 ? new IntPtr(long.Parse(c[1])) : IntPtr.Zero;
    int[] n = new int[7];
    for (int i = c[0] == "embed" ? 3 : 2; i < c.Length && i < 7; i++) int.TryParse(c[i], out n[i]);
    switch (c[0]) {
      case "find": return Find((uint)child.ToInt64()).ToInt64() + "\t" + (Alive((uint)child.ToInt64()) ? 1 : 0);
      case "embed": Embed(child, new IntPtr(long.Parse(c[2])), n[3], n[4], n[5], int.Parse(c[6])); Watch(child); return "";
      case "move": Place(child, n[2], n[3], n[4], n[5]); return "";
      case "focus": return Activate(child);
      case "unwatch": watched = IntPtr.Zero; DropFrame(); return "";
      case "front": return Front(child) ? "1" : "0";
      case "release": Release(child, n[2], n[3], n[4], n[5]); return "";
      case "close": return Close(child, uint.Parse(c[2])).ToString();
      case "exists": return IsWindow(child) ? "1" : "0";
      case "trim": Trim(c); return "";
    }
    throw new Exception("unknown command " + c[0]);
  }

  // == The game's window ==

  // The program's main window: visible, not owned by another window, the biggest.
  static IntPtr Find(uint pid) {
    IntPtr best = IntPtr.Zero; long bestArea = 0;
    EnumWindows((h, l) => {
      uint owner; GetWindowThreadProcessId(h, out owner);
      if (owner != pid || !IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
      RECT r; GetWindowRect(h, out r);
      long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
      if (area > bestArea && r.Right - r.Left >= 200) { best = h; bestArea = area; }
      return true;
    }, IntPtr.Zero);
    return best;
  }

  // The game goes into a window of this helper's, and that one into the
  // launcher's: a window hands the mouse moving over it, or a click, to the
  // window around it first and waits for the answer. Straight inside the
  // launcher's, the game stood still for as long as the launcher was busy.
  static IntPtr frame;
  static readonly Answerer answerer = Answer;
  static IntPtr Answer(IntPtr h, uint m, IntPtr w, IntPtr l) {
    if (m == 0x20 || m == 0x21) return IntPtr.Zero; // WM_SETCURSOR, WM_MOUSEACTIVATE: as the game likes
    if (m == 0x14) return new IntPtr(1); // WM_ERASEBKGND
    if (m == 0x2) PostQuitMessage(0);
    return DefWindowProcW(h, m, w, l);
  }
  static void MakeFrame(IntPtr parent) {
    ManualResetEvent made = new ManualResetEvent(false);
    Thread thread = new Thread(() => {
      WNDCLASS c = new WNDCLASS(); c.proc = answerer; c.name = "RadonGame";
      RegisterClassW(ref c);
      frame = CreateWindowExW((uint)WS_EX_NOPARENTNOTIFY, c.name, "", 0x46000000, 0, 0, 1, 1, parent, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
      made.Set();
      MSG m; while (GetMessageW(out m, IntPtr.Zero, 0, 0) > 0) DispatchMessageW(ref m);
    });
    thread.IsBackground = true;
    thread.Start();
    made.WaitOne();
  }
  static void DropFrame() {
    if (frame != IntPtr.Zero) PostMessage(frame, 0x10, IntPtr.Zero, IntPtr.Zero);
    frame = IntPtr.Zero;
  }
  static void Place(IntPtr child, int x, int y, int w, int h) {
    if (frame != IntPtr.Zero) { SetWindowPos(frame, IntPtr.Zero, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW); x = y = 0; }
    SetWindowPos(child, IntPtr.Zero, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
  }
  // The launcher's window, from the game's.
  static IntPtr Outer(IntPtr child) {
    IntPtr around = GetAncestor(child, 1);
    return around == frame && frame != IntPtr.Zero ? GetAncestor(around, 1) : around;
  }

  static void Embed(IntPtr child, IntPtr parent, int x, int y, int w, int h) {
    DropFrame();
    MakeFrame(parent);
    savedStyle = GetLong(child, GWL_STYLE).ToInt64();
    savedEx = GetLong(child, GWL_EXSTYLE).ToInt64();
    long style = (savedStyle & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) | WS_CHILD | WS_CLIPSIBLINGS;
    long ex = (savedEx & ~(WS_EX_APPWINDOW | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_DLGMODALFRAME)) | WS_EX_NOPARENTNOTIFY;
    SetLong(child, GWL_STYLE, new IntPtr(style));
    SetLong(child, GWL_EXSTYLE, new IntPtr(ex));
    if (SetParent(child, frame != IntPtr.Zero ? frame : parent) == IntPtr.Zero && Marshal.GetLastWin32Error() != 0) {
      int error = Marshal.GetLastWin32Error();
      SetLong(child, GWL_STYLE, new IntPtr(savedStyle));
      SetLong(child, GWL_EXSTYLE, new IntPtr(savedEx));
      DropFrame();
      throw new Exception("SetParent failed (" + error + ")");
    }
    SetWindowPos(child, IntPtr.Zero, 0, 0, w, h, SWP_FRAMECHANGED | SWP_SHOWWINDOW);
    Place(child, x, y, w, h);
  }

  // The game reads the keyboard and mouse as raw input, which Windows sends
  // only to the program that owns the active (foreground) window. A child
  // window cannot normally be the active one, so when the launcher's window
  // is activated (Alt+Tab, the taskbar, a click) the launcher gets the input
  // and the game none. This makes the game's window the active one again:
  // for a moment it is not marked as a child, which SetActiveWindow needs.
  // Only while the launcher's window is the foreground (never takes it from
  // another program or a launcher dialog), and not during a move, resize,
  // menu or button press on the frame (activating then would cancel it).
  // "active" | "background" | "busy" | "failed"
  static string Activate(IntPtr child) {
    IntPtr parent = Outer(child);
    Raise(child);
    IntPtr fg = GetForegroundWindow();
    if (fg != parent && fg != child) return "background";
    uint pid; uint thread = GetWindowThreadProcessId(child, out pid);
    GUITHREADINFO g = new GUITHREADINFO(); g.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    if (fg == parent && GetGUIThreadInfo(GetWindowThreadProcessId(parent, out pid), ref g) && ((g.flags & 0x16) != 0 || g.capture != IntPtr.Zero)) return "busy";
    uint mine = GetCurrentThreadId();
    AttachThreadInput(mine, thread, true);
    try {
      if (fg != child) {
        long style = GetLong(child, GWL_STYLE).ToInt64();
        SetLong(child, GWL_STYLE, new IntPtr(style & ~WS_CHILD));
        SetActiveWindow(child);
        SetLong(child, GWL_STYLE, new IntPtr(style));
      }
      SetFocus(child);
    } finally {
      AttachThreadInput(mine, thread, false);
    }
    return GetForegroundWindow() == child ? "active" : "failed";
  }

  // Above the launcher's own child windows: Chromium makes a new one, on top,
  // each time its window shows again (restored, no longer covered), and the
  // mouse would then go to the launcher's page.
  static void Raise(IntPtr child) {
    IntPtr top = frame != IntPtr.Zero ? frame : child;
    if ((GetLong(top, GWL_STYLE).ToInt64() & WS_CHILD) != 0 && GetWindow(GetAncestor(top, 1), 5) != top) SetWindowPos(top, IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  }

  // Keeps the game on top of those (every 250 ms) while it is inside, and
  // says whether the two are in front.
  static IntPtr watched = IntPtr.Zero;
  static int front;
  static Timer watcher;
  static void Watch(IntPtr child) {
    watched = child;
    front = -1;
    Thread pulse = new Thread(() => Pulse(child));
    pulse.IsBackground = true;
    pulse.Start();
    if (watcher == null) watcher = new Timer(_ => { IntPtr c = watched; if (c != IntPtr.Zero && IsWindow(c)) { Raise(c); Tell(Front(c) ? 1 : 0); } }, null, 250, 250);
  }
  // Asks the game's window for a sign of life each second.
  static void Pulse(IntPtr child) {
    System.Diagnostics.Stopwatch time = new System.Diagnostics.Stopwatch();
    while (watched == child && IsWindow(child)) {
      IntPtr answer;
      time.Reset(); time.Start();
      SendMessageTimeoutW(child, 0, IntPtr.Zero, IntPtr.Zero, 0, 30000, out answer);
      if (time.ElapsedMilliseconds > 700 && watched == child) Say("s\t" + time.ElapsedMilliseconds);
      Thread.Sleep(1000);
    }
  }
  static void Tell(int now) {
    if (now == front) return;
    front = now;
    Say("f\t" + now);
  }

  static bool Front(IntPtr child) {
    IntPtr fg = GetForegroundWindow();
    return fg != IntPtr.Zero && (fg == child || fg == Outer(child));
  }

  // Asks the program to close (WM_CLOSE, what its X sends): the window inside
  // the launcher (EnumWindows leaves child windows out), and its own windows
  // with a title bar, shown or not. How many were asked.
  static int Close(IntPtr child, uint pid) {
    int asked = 0;
    uint owner;
    if (child != IntPtr.Zero && GetWindowThreadProcessId(child, out owner) != 0 && owner == pid && PostMessage(child, 0x10, IntPtr.Zero, IntPtr.Zero)) asked++;
    EnumWindows((h, l) => {
      uint of; GetWindowThreadProcessId(h, out of);
      if (of != pid || h == child || GetWindow(h, 4) != IntPtr.Zero) return true;
      if (!IsWindowVisible(h) && (GetLong(h, GWL_STYLE).ToInt64() & WS_CAPTION) != WS_CAPTION) return true;
      if (PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero)) asked++;
      return true;
    }, IntPtr.Zero);
    return asked;
  }

  static bool Alive(uint pid) {
    try { System.Diagnostics.Process.GetProcessById((int)pid); return true; } catch { return false; }
  }

  // A normal window again: title bar, frame and taskbar button, whatever style
  // the client started with (it is sometimes a frameless popup at first).
  static void Release(IntPtr child, int x, int y, int w, int h) {
    watched = IntPtr.Zero;
    const long WS_OVERLAPPEDWINDOW = 0xCF0000L, WS_VISIBLE = 0x10000000L, WS_CLIPCHILDREN = 0x2000000L;
    SetParent(child, IntPtr.Zero);
    DropFrame();
    long style = (GetLong(child, GWL_STYLE).ToInt64() & ~(WS_CHILD | WS_POPUP)) | WS_OVERLAPPEDWINDOW | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN;
    SetLong(child, GWL_STYLE, new IntPtr(style));
    SetLong(child, GWL_EXSTYLE, new IntPtr((savedEx & ~WS_EX_DLGMODALFRAME) | WS_EX_APPWINDOW | WS_EX_WINDOWEDGE));
    SetWindowPos(child, IntPtr.Zero, x, y, w, h, SWP_FRAMECHANGED | SWP_SHOWWINDOW);
    SetForegroundWindow(child);
  }

  // What these programs, and this one, have in memory without using it goes
  // back to Windows; what they still need comes back by itself.
  static void Trim(string[] pids) {
    for (int i = 1; i < pids.Length; i++) {
      IntPtr p = OpenProcess(0x500, false, uint.Parse(pids[i])); // set quota, query
      if (p == IntPtr.Zero) continue;
      EmptyWorkingSet(p);
      CloseHandle(p);
    }
    GC.Collect();
    EmptyWorkingSet(new IntPtr(-1));
  }
}
`;

// Without indents and comment lines.
const short = (code) => code.replace(/^\s+(?:\/\/.*)?/gm, '');

module.exports = function windowsHelper() {
  let now = null; // { process, up, windows: [], guards: [], lines: [], buffer, errors }
  let ending = null;

  function start() {
    clearTimeout(ending);
    if (now && now.alive()) return now;
    const encoded = Buffer.from(short(SCRIPT), 'utf16le').toString('base64');
    // The 32-bit Windows 7 build on 64-bit Windows: the 64-bit PowerShell
    // (the window calls are the 64-bit ones).
    const sysnative = path.join(process.env.SystemRoot || 'C:\\Windows', 'Sysnative', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const shell = process.arch === 'ia32' && process.env.PROCESSOR_ARCHITEW6432 && fs.existsSync(sysnative) ? sysnative : 'powershell.exe';
    // InputFormat None: PowerShell 2.0 (Windows 7) otherwise reads the lines meant for the script.
    const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const state = { process: child, windows: [], guards: [], lines: [], buffer: '', errors: '', gone: false };
    state.alive = () => !state.gone && child.exitCode === null;
    let isUp;
    state.up = new Promise((resolve) => { isUp = resolve; });
    const gone = () => {
      state.gone = true;
      isUp(false);
      const why = state.errors.trim().slice(0, 300);
      for (const waiting of state.windows.splice(0)) waiting.reject(new Error(`the window helper stopped${why ? `: ${why}` : ''}`));
      for (const waiting of state.guards.splice(0)) waiting(null);
    };
    child.on('error', gone);
    child.on('exit', gone);
    child.stdin.on('error', () => { /* it ended: exit tells */ });
    child.stderr.on('data', (text) => { state.errors = (state.errors + text).slice(-2000); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      state.buffer += text;
      let at;
      while ((at = state.buffer.indexOf('\n')) >= 0) {
        const [kind, ...fields] = state.buffer.slice(0, at).split('\t');
        state.buffer = state.buffer.slice(at + 1);
        if (kind === 'ready') isUp(true);
        else if (kind === 'f') helper.onFront(fields[0] === '1');
        else if (kind === 's') helper.onStill(Number(fields[0]));
        else if (kind === 'w') {
          const waiting = state.windows.shift();
          if (!waiting) continue;
          if (fields[0] === 'ok') waiting.resolve(fields.slice(1));
          else waiting.reject(new Error(fields[1] || 'the window helper could not do it'));
        } else if (kind === 'g' && fields[0] === 'done' && fields.length === 1) {
          const waiting = state.guards.shift();
          const { lines } = state;
          state.lines = [];
          if (waiting) waiting(lines);
        } else if (kind === 'g') state.lines.push(fields.join('\t'));
      }
    });
    child.stdin.write(`${Buffer.from(short(WINDOWS)).toString('base64')}\n`);
    now = state;
    return state;
  }

  async function window(command, timeoutMs = 10000) {
    const state = now && now.alive() ? now : start();
    if (!await state.up) throw new Error(`the window helper did not start${state.errors ? `: ${state.errors.trim().slice(0, 300)}` : ''}`);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`the window helper did not answer (${command.split(' ')[0]})`)), timeoutMs);
      state.windows.push({ resolve: (fields) => { clearTimeout(timer); resolve(fields); }, reject: (error) => { clearTimeout(timer); reject(error); } });
      state.process.stdin.write(`w ${command}\n`);
    });
  }

  async function guard(command, state = start()) {
    if (!await state.up || !state.alive()) return null;
    return new Promise((resolve) => {
      state.guards.push(resolve);
      state.process.stdin.write(`${command}\n`);
    });
  }

  function end() {
    const state = now;
    now = null;
    if (!state || !state.alive()) return;
    try { state.process.stdin.end(); } catch (error) { /* gone */ }
    setTimeout(() => { if (state.alive()) state.process.kill(); }, 1000).unref();
  }

  const helper = {
    start, window, guard, onFront: () => {}, onStill: () => {},
    running: () => Boolean(now && now.alive()),
    trim: (pids = []) => (now && now.alive() ? window(['trim', ...pids].join(' ')).then(() => true, () => false) : Promise.resolve(false)),
    stop(ms = 0) {
      clearTimeout(ending);
      if (!ms) { end(); return; }
      ending = setTimeout(end, ms);
      ending.unref();
    },
  };
  return helper;
};
Object.assign(module.exports, { SCRIPT, WINDOWS, short });
