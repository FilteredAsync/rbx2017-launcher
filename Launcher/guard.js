'use strict';

// Keeps script executors out of the running game (Windows). Executors work
// by getting their own code into the game's process, so this
//   1. locks the process: other programs of this Windows user can no longer
//      write into it or start code in it (they get "access denied");
//   2. looks every few seconds for code that is in it anyway: DLLs that are
//      neither the game's, Windows' nor signed, code outside any DLL that
//      runs or belongs to an executor, and changes to the game's own code.
// What it finds ends the game, and the server is told (guard.js is only half
// of it: the server wants to hear from it, lib/playguard.js).
//
// It cannot stop everybody: whoever is administrator of the PC can undo
// anything done here. The game servers' own checks (lib/anticheat.js) do not
// depend on it.
//
// Electron cannot look into another process, so a PowerShell helper does it,
// like embed.js: no files on disk, and nothing newer than PowerShell 2.0
// (Windows 7) in it. It only ever opens the game it was given.
//
//   const guard = require('./guard')({ log });
//   guard.warmUp()              starts the helper (takes a second)
//   await guard.files(exe)      -> { 'RobloxPlayerBeta.exe': sha256, 'fmod.dll': sha256 }
//   shaders: the sha256 of the d3d11.dll next to the game when it is our own
//   (shaders.js), for announce() and protect(); any other one ends the game
//   const watch = guard.start({ pid, exe, onFound, onLost })
//   await watch.ready           true, or false when it cannot work on this PC (watch.why)
//   watch.working()             it looked at the game within the last seconds
//   watch.stop()                the game closed
//   guard.announce(), guard.protect()   both for a whole game, with the server told
//   onFound({ kind, detail, act })   act false: worth knowing, no reason to end the game
//   onLost()                    it worked and then stopped (somebody ended the helper)

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Lines in: "open <pid> <exe>", "scan", "sign <path>", "close". Lines out:
// fields separated by tabs, "done" after each command.
const HELPER = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
public static class GameGuard {
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr p, IntPtr at, byte[] into, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll")] static extern IntPtr VirtualQueryEx(IntPtr p, IntPtr at, out REGION r, IntPtr size);
  [DllImport("psapi.dll", CharSet = CharSet.Unicode)] static extern uint GetMappedFileNameW(IntPtr p, IntPtr at, StringBuilder name, uint size);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint QueryDosDeviceW(string drive, StringBuilder target, uint size);
  [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint what, uint pid);
  [DllImport("kernel32.dll")] static extern bool Thread32First(IntPtr s, ref THREAD t);
  [DllImport("kernel32.dll")] static extern bool Thread32Next(IntPtr s, ref THREAD t);
  [DllImport("kernel32.dll")] static extern IntPtr OpenThread(uint access, bool inherit, uint tid);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationThread(IntPtr t, int what, out IntPtr value, int size, IntPtr used);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string text, uint revision, out IntPtr sd, IntPtr size);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetKernelObjectSecurity(IntPtr h, uint what, IntPtr sd);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
  [DllImport("kernel32.dll")] static extern bool CheckRemoteDebuggerPresent(IntPtr p, out bool there);
  [StructLayout(LayoutKind.Sequential)] struct REGION { public IntPtr Base, Allocation; public uint FirstProtect; public IntPtr Size; public uint State, Protect, Type; }
  [StructLayout(LayoutKind.Sequential)] struct THREAD { public uint Size, Usage, Id, Owner; public int A, B; public uint Flags; }
  const uint COMMIT = 0x1000, IMAGE = 0x1000000, EXECUTE = 0xF0;
  static readonly long END = IntPtr.Size == 4 ? 0x7FFF0000L : 0x100000000L; // the game is a 32-bit program

  static IntPtr process = IntPtr.Zero;
  static uint id;
  static string exe;
  static long codeAt, codeFrom; static byte[] code; // the game's own code as it should be in memory
  static Dictionary<long, string> images = new Dictionary<long, string>();
  static Dictionary<long, long[]> blocks = new Dictionary<long, long[]>(); // block -> its size, how often it was looked at
  static Dictionary<uint, bool> threads = new Dictionary<uint, bool>();

  public static string Open(uint pid, string file) {
    Close();
    // query, read memory, read and write its access list, wait
    process = OpenProcess(0x400 | 0x10 | 0x20000 | 0x40000 | 0x100000, false, pid);
    if (process == IntPtr.Zero) return "open " + Marshal.GetLastWin32Error();
    id = pid; exe = file;
    return Lock();
  }

  // Who may do what with the game's process. Windows itself (also antivirus):
  // everything. This user: read it, see it, wait for it, end it (0x101411 =
  // query, VM_READ, SYNCHRONIZE, TERMINATE) -- enough for Task Manager, the
  // path, and read-only overlays, but NOT VM_WRITE, VM_OPERATION,
  // CREATE_THREAD or DUP_HANDLE, which is what putting code into it needs.
  // Administrators: close and query. "OW": the owner may not widen this again.
  static string Lock() {
    string me = System.Security.Principal.WindowsIdentity.GetCurrent().User.Value;
    string list = "D:P(A;;0x1FFFFF;;;SY)(A;;0x101001;;;BA)(A;;0x101411;;;" + me + ")(A;;0x1000;;;OW)";
    IntPtr sd;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(list, 1, out sd, IntPtr.Zero)) return "list " + Marshal.GetLastWin32Error();
    try { return SetKernelObjectSecurity(process, 0x80000004, sd) ? "" : "lock " + Marshal.GetLastWin32Error(); } finally { LocalFree(sd); }
  }

  public static void Close() {
    if (process != IntPtr.Zero) CloseHandle(process);
    process = IntPtr.Zero; code = null;
    images.Clear(); blocks.Clear(); threads.Clear();
  }

  static byte[] Read(long at, int size) {
    byte[] bytes = new byte[size]; IntPtr read;
    ReadProcessMemory(process, new IntPtr(at), bytes, new IntPtr(size), out read);
    if (read.ToInt64() == size) return bytes;
    byte[] less = new byte[read.ToInt64()];
    Array.Copy(bytes, less, less.Length);
    return less;
  }

  static string MappedName(long at) {
    StringBuilder name = new StringBuilder(1024);
    return GetMappedFileNameW(process, new IntPtr(at), name, 1024) == 0 ? "" : name.ToString();
  }

  // "\Device\HarddiskVolume3\..." -> "C:\..."
  static string DrivePath(string full) {
    foreach (string drive in Environment.GetLogicalDrives()) {
      StringBuilder target = new StringBuilder(512);
      if (QueryDosDeviceW(drive.Substring(0, 2), target, 512) != 0 && full.StartsWith(target + "\\", StringComparison.OrdinalIgnoreCase)) return drive.Substring(0, 2) + full.Substring(target.Length);
    }
    return full;
  }

  // The code section from the file, moved to where Windows put the program.
  static void ReadOwnCode(long at) {
    byte[] file = File.ReadAllBytes(exe);
    int pe = BitConverter.ToInt32(file, 0x3c), sections = BitConverter.ToUInt16(file, pe + 6), table = pe + 24 + BitConverter.ToUInt16(file, pe + 20);
    long moved = at - BitConverter.ToUInt32(file, pe + 24 + 28);
    codeAt = BitConverter.ToUInt32(file, table + 12);
    int size = (int)Math.Min(BitConverter.ToUInt32(file, table + 8), BitConverter.ToUInt32(file, table + 16));
    byte[] bytes = new byte[size];
    Array.Copy(file, BitConverter.ToInt32(file, table + 20), bytes, 0, size);
    long relocations = BitConverter.ToUInt32(file, pe + 24 + 136), left = BitConverter.ToUInt32(file, pe + 24 + 140), from = 0;
    for (int i = 0; i < sections; i++) {
      long start = BitConverter.ToUInt32(file, table + i * 40 + 12);
      if (relocations >= start && relocations < start + BitConverter.ToUInt32(file, table + i * 40 + 16)) from = relocations - start + BitConverter.ToUInt32(file, table + i * 40 + 20);
    }
    while (from > 0 && left > 8) {
      long page = BitConverter.ToUInt32(file, (int)from); int length = BitConverter.ToInt32(file, (int)from + 4);
      if (length < 8) break;
      for (int i = 8; i < length; i += 2) {
        int entry = BitConverter.ToUInt16(file, (int)from + i);
        long where = page + (entry & 0xFFF) - codeAt;
        if (entry >> 12 != 3 || where < 0 || where + 4 > size) continue;
        uint value = (uint)(BitConverter.ToUInt32(bytes, (int)where) + moved);
        bytes[where] = (byte)value; bytes[where + 1] = (byte)(value >> 8); bytes[where + 2] = (byte)(value >> 16); bytes[where + 3] = (byte)(value >> 24);
      }
      from += length; left -= length;
    }
    codeAt += at; codeFrom = at; code = bytes;
  }

  static readonly string[] WORDS = { "getrawmetatable", "hookfunction", "getgenv", "getsenv", "newcclosure", "checkcaller", "getnamecallmethod", "setreadonly", "firetouchinterest", "fireclickdetector", "getconnections", "gethiddenproperty", "readfile", "writefile", "loadstring" };

  // What an executor adds to Lua, by name, in a block of memory.
  static int Words(long at, long size) {
    Dictionary<string, bool> found = new Dictionary<string, bool>();
    for (long done = 0; done < size && done < 0x4000000; done += 0x100000) {
      string text = Encoding.GetEncoding(28591).GetString(Read(at + done, (int)Math.Min(0x100040, size - done)));
      foreach (string word in WORDS) if (!found.ContainsKey(word) && text.IndexOf(word, StringComparison.Ordinal) >= 0) found[word] = true;
    }
    return found.Count;
  }

  public static List<string> Scan() {
    List<string> lines = new List<string>();
    REGION r; long at = 0; int size = Marshal.SizeOf(typeof(REGION));
    Dictionary<long, long> running = new Dictionary<long, long>(); // blocks with code in them -> how much of it
    Dictionary<long, long> whole = new Dictionary<long, long>();
    List<long[]> known = new List<long[]>(); // the DLLs and programs in it
    Dictionary<long, bool> here = new Dictionary<long, bool>();
    int looked = 0;
    while (VirtualQueryEx(process, new IntPtr(at), out r, new IntPtr(size)) != IntPtr.Zero && looked++ < 400000) {
      long start = r.Base.ToInt64(), length = r.Size.ToInt64(), block = r.Allocation.ToInt64();
      if (length <= 0) break;
      if (r.State == COMMIT) {
        if (r.Type == IMAGE) {
          known.Add(new long[] { start, start + length });
          if (!here.ContainsKey(block)) {
            here[block] = true;
            string name = MappedName(block), before;
            if (images.TryGetValue(block, out before) && before == name) { at = start + length; if (at >= END) break; continue; }
            images[block] = name;
            string file = DrivePath(name);
            if (code == null && string.Equals(file, exe, StringComparison.OrdinalIgnoreCase)) ReadOwnCode(block);
            lines.Add("image\t" + file);
          }
        } else {
          long sum; whole.TryGetValue(block, out sum); whole[block] = sum + length;
          if ((r.Protect & EXECUTE) != 0) { running.TryGetValue(block, out sum); running[block] = sum + length; }
        }
      }
      at = start + length;
      if (at >= END) break;
    }
    if (looked == 0) { lines.Add("gone"); return lines; }

    foreach (KeyValuePair<long, long> item in running) {
      // A new block may still be filled: looked at five times, then now and again.
      long[] before;
      if (!blocks.TryGetValue(item.Key, out before) || before[0] != whole[item.Key]) before = new long[] { whole[item.Key], 0 };
      blocks[item.Key] = before;
      if (++before[1] > 5 && before[1] % 10 != 0) continue;
      byte[] head = Read(item.Key, 2);
      bool program = head.Length == 2 && head[0] == 0x4D && head[1] == 0x5A;
      lines.Add("block\t" + item.Key.ToString("X") + "\t" + item.Value + "\t" + whole[item.Key] + "\t" + (program ? 1 : 0) + "\t" + Words(item.Key, whole[item.Key]));
    }

    IntPtr snapshot = CreateToolhelp32Snapshot(4, 0);
    THREAD t = new THREAD(); t.Size = (uint)Marshal.SizeOf(typeof(THREAD));
    for (bool more = Thread32First(snapshot, ref t); more; more = Thread32Next(snapshot, ref t)) {
      if (t.Owner != id || threads.ContainsKey(t.Id)) continue;
      IntPtr thread = OpenThread(0x40, false, t.Id), begin;
      if (thread == IntPtr.Zero) continue;
      int bad = NtQueryInformationThread(thread, 9, out begin, IntPtr.Size, IntPtr.Zero);
      CloseHandle(thread);
      if (bad != 0) continue;
      threads[t.Id] = true;
      long first = begin.ToInt64(); bool ours = first == 0 || first >= END;
      foreach (long[] range in known) if (first >= range[0] && first < range[1]) ours = true;
      if (!ours) lines.Add("thread\t" + first.ToString("X"));
    }
    CloseHandle(snapshot);

    if (code != null) {
      int changed = 0; string where = "";
      for (int done = 0; done < code.Length; done += 0x40000) {
        byte[] now = Read(codeAt + done, Math.Min(0x40000, code.Length - done));
        for (int i = 0; i < now.Length; i++) {
          if (now[i] == code[done + i]) continue;
          changed++;
          if (changed <= 8) where += " " + (codeAt - codeFrom + done + i).ToString("X");
        }
      }
      lines.Add("code\t" + changed + "\t" + where.Trim());
    } else lines.Add("nocode");
    bool debugged;
    if (CheckRemoteDebuggerPresent(process, out debugged) && debugged) lines.Add("debugger");
    return lines;
  }
}
'@
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$in = New-Object System.IO.StreamReader ([Console]::OpenStandardInput()), (New-Object System.Text.UTF8Encoding $false)
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = $in.ReadLine())) {
  $word, $rest = $line -split ' ', 2
  try {
    switch ($word) {
      'open' { $which, $file = $rest -split ' ', 2; $problem = [GameGuard]::Open([uint32]$which, $file); if ($problem) { "problem${'`'}t$problem" } }
      'scan' { [GameGuard]::Scan() }
      'sign' { $s = Get-AuthenticodeSignature -FilePath ($rest -replace '([\[\]])', '${'`'}$1'); "sign${'`'}t$($s.Status)${'`'}t$(if ($s.SignerCertificate) { $s.SignerCertificate.Subject })" }
      'close' { [GameGuard]::Close() }
    }
  } catch { "problem${'`'}t$($_.Exception.Message)" }
  'done'
}
`;

const LOOK_MS = 4000;
const WORKING_MS = 20000;
// Bytes of its own code the 2017 client fills in when it starts (it is 4).
const OWN_CHANGES = 8;
const BIG_BLOCK = 64 * 1024;
const BEAT_MS = 20000;

// Windows' own folders with DLLs (its drivers' too), which only Windows and
// administrators can write to. The few open to everybody are left out: a DLL
// there has to be signed.
const OPEN_FOLDERS = /^sys(?:tem32|wow64)\\(?:tasks|spool|fxstmp|com\\dmp|microsoft\\crypto)\\/;
function windowsOwn(file, windows = process.env.SystemRoot || 'C:\\Windows') {
  const lower = file.toLowerCase();
  const root = `${windows.toLowerCase()}\\`;
  if (!lower.startsWith(root)) return false;
  const inside = lower.slice(root.length);
  return /^(?:system32|syswow64|winsxs|systemapps|assembly|microsoft\.net)\\/.test(inside) && !OPEN_FOLDERS.test(inside);
}

const adminFolder = (file) => /^[a-z]:\\program files(?: \(x86\))?\\/i.test(file);

// What one line of a look means: null (nothing), { sign: path } (it depends on
// the file's signature), { own: path } (has to be our d3d11.dll), { base } (the
// game's own changes), or a finding.
// state: { exe, blocks: Map(address -> size), base: null or a line, shaders }.
function judge(line, state) {
  const [what, ...rest] = line.split('\t');
  if (what === 'image') {
    const file = rest[0];
    if (!file) return { kind: 'dll', detail: 'a DLL without a file', act: true };
    const lower = file.toLowerCase();
    if (lower === state.exe.toLowerCase() || windowsOwn(file)) return null;
    // The server compares this one with its own copy (files below).
    if (lower === path.win32.join(path.win32.dirname(state.exe), 'fmod.dll').toLowerCase()) return null;
    if (state.shaders && lower === path.win32.join(path.win32.dirname(state.exe), 'd3d11.dll').toLowerCase()) return { own: file };
    return { sign: file };
  }
  if (what === 'block') {
    const [at, , whole, program, words] = rest;
    state.blocks.set(parseInt(at, 16), Number(whole));
    if (Number(words) >= 3) return { kind: 'executor', detail: `executor functions in memory (${words})`, act: true };
    if (program === '1') return { kind: 'hidden', detail: 'a hidden DLL', act: true };
    // Some graphics drivers write code of their own.
    if (Number(whole) >= 8 * BIG_BLOCK) return { kind: 'hidden', detail: `code outside any DLL (${Math.round(Number(whole) / 1024)} KB)`, act: false };
    return null;
  }
  if (what === 'thread') {
    const start = parseInt(rest[0], 16);
    const block = [...state.blocks].find(([at, size]) => start >= at && start < at + size);
    // Antivirus programs run a few bytes of their own; an executor is bigger.
    return { kind: 'hidden', detail: `code outside any DLL runs${block ? ` (${Math.round(block[1] / 1024)} KB)` : ''}`, act: Boolean(block && block[1] >= BIG_BLOCK) };
  }
  if (what === 'code') {
    // The first look may come before the client has made its own.
    if (line === state.base) return null;
    if ((state.base === null || state.base.startsWith('code\t0\t')) && Number(rest[0]) <= OWN_CHANGES) return { base: line };
    return { kind: 'code', detail: `the game's code was changed (${rest[0]} bytes)`, act: true };
  }
  if (what === 'debugger') return { kind: 'debugger', detail: 'a debugger is attached to the game', act: true };
  return null;
}

// A DLL's signature. Unsigned ones in Program Files (overlays, tools an
// administrator installed) are only told.
function judgeSigned(file, status) {
  if (status === 'Valid') return null;
  return { kind: 'dll', detail: `${path.win32.basename(file)} is not signed`, file, act: !adminFolder(file) };
}

// What the player reads when the game is closed for it.
function reason(found) {
  if (found.kind === 'dll') return `The game closed because another program was inside it: ${found.file ? path.win32.basename(found.file) : 'an unknown DLL'}. Close that program and play again.`;
  if (found.kind === 'debugger') return 'The game closed because a debugger was attached to it.';
  return 'The game closed because a program was changing it. Close any cheats and play again.';
}

module.exports = function guard({ log = () => {} } = {}) {
  let helper = null; // { process, up, waiting, lines, buffer }

  function warmUp() {
    if (helper && helper.process.exitCode === null) return helper;
    const encoded = Buffer.from(HELPER.replace(/^\s+(?:\/\/.*)?/gm, ''), 'utf16le').toString('base64');
    // As in embed.js: the 64-bit PowerShell for the 32-bit Windows 7 build.
    const sysnative = path.join(process.env.SystemRoot || 'C:\\Windows', 'Sysnative', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const shell = process.arch === 'ia32' && process.env.PROCESSOR_ARCHITEW6432 && fs.existsSync(sysnative) ? sysnative : 'powershell.exe';
    const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const state = { process: child, waiting: null, lines: [], buffer: '' };
    state.up = new Promise((resolve) => { state.isUp = resolve; });
    const gone = () => {
      state.isUp(false);
      if (state.waiting) state.waiting(null);
      state.waiting = null;
    };
    child.on('error', gone);
    child.on('exit', gone);
    child.stdin.on('error', () => { /* it ended: exit tells */ });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      state.buffer += text;
      let at;
      while ((at = state.buffer.indexOf('\n')) >= 0) {
        const line = state.buffer.slice(0, at).replace(/\r$/, '');
        state.buffer = state.buffer.slice(at + 1);
        if (line === 'ready') state.isUp(true);
        else if (line === 'done') {
          const answer = state.waiting;
          const { lines } = state;
          state.waiting = null;
          state.lines = [];
          if (answer) answer(lines);
        } else if (line) state.lines.push(line);
      }
    });
    helper = state;
    return state;
  }

  // One command after the other; its lines, or null when the helper is gone.
  let chain = Promise.resolve();
  function ask(state, command) {
    const run = async () => {
      if (!await state.up || state.process.exitCode !== null) return null;
      return new Promise((resolve) => {
        state.waiting = resolve;
        state.process.stdin.write(`${command}\n`);
      });
    };
    const result = chain.then(run, run);
    chain = result.catch(() => {});
    return result;
  }

  const sha256 = (file) => new Promise((resolve) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('error', () => resolve(null)).on('end', () => resolve(hash.digest('hex')));
  });

  async function files(exe, shaders = null) {
    const list = [exe, path.join(path.dirname(exe), 'fmod.dll')];
    if (shaders) list.push(path.join(path.dirname(exe), 'd3d11.dll'));
    return Object.fromEntries(await Promise.all(list.map(async (file) => [path.basename(file), await sha256(file)])));
  }

  function start({ pid, exe, shaders = null, onFound = () => {}, onLost = () => {} }) {
    const state = warmUp();
    // Windows names the file as it really is, not through a link to its folder.
    try { exe = fs.realpathSync.native(exe); } catch (error) { /* as given */ }
    const seen = { exe, blocks: new Map(), base: null, shaders };
    const told = new Set();
    const watch = { why: null, lastLook: 0, stopped: false };
    let timer = null;

    async function look() {
      const lines = await ask(state, 'scan');
      if (watch.stopped || (lines && lines[0] === 'gone')) return false;
      if (lines === null) throw new Error('its helper ended');
      const failed = lines.find((line) => line.startsWith('problem'));
      if (failed) throw new Error(failed.split('\t')[1]);
      const findings = [];
      for (const line of lines) {
        let found = judge(line, seen);
        if (found && found.base) { seen.base = found.base; found = null; }
        if (found && found.own) {
          found = await sha256(found.own) === shaders ? null : { kind: 'dll', detail: 'd3d11.dll is not the one from the server', file: found.own, act: true };
        }
        if (found && found.sign) {
          const answer = await ask(state, `sign ${found.sign}`);
          if (answer === null) throw new Error('its helper ended');
          const [, status = 'Unknown', signer = ''] = (answer.find((text) => text.startsWith('sign')) || '').split('\t');
          const { sign } = found;
          found = judgeSigned(sign, status);
          log(`Protection: ${path.win32.basename(sign)} in the game: ${status === 'Valid' ? `signed by ${(/(?:^|, )(?:O|CN)="?([^",]+)/.exec(signer) || [])[1] || 'somebody'}` : `${status}, ${sign}`}`);
        }
        if (found) findings.push(found);
      }
      watch.lastLook = Date.now();
      for (const found of findings) {
        if (watch.stopped) break;
        if (told.has(found.detail)) continue;
        told.add(found.detail);
        log(`Protection: ${found.detail}${found.file ? ` (${found.file})` : ''}${found.act ? '' : ' [only noted]'}`);
        onFound(found);
      }
      return true;
    }

    async function loop() {
      try {
        if (!await look()) return;
      } catch (error) {
        if (watch.stopped) return;
        log(`Protection stopped: ${error.message}`);
        onLost();
        return;
      }
      if (!watch.stopped) timer = setTimeout(loop, LOOK_MS);
    }

    watch.ready = (async () => {
      const answer = await ask(state, `open ${pid} ${exe}`);
      if (answer === null) watch.why = 'PowerShell did not start';
      else if (answer.length) watch.why = answer[0].split('\t')[1] || 'unknown';
      if (watch.why) {
        log(`Protection is not running: ${watch.why}`);
        return false;
      }
      watch.lastLook = Date.now();
      loop();
      return true;
    })();
    watch.working = () => !watch.stopped && Date.now() - watch.lastLook < WORKING_MS;
    watch.stop = () => {
      if (watch.stopped) return;
      watch.stopped = true;
      clearTimeout(timer);
      if (state.process.exitCode === null) state.process.stdin.end(); // the next game gets a new one
      if (helper === state) helper = null;
      chain = Promise.resolve();
    };
    return watch;
  }

  // A game about to start, for the server (lib/playguard.js): which files it
  // is made of. post(body) gives the server's answer, null from an older one.
  // Changed files are downloaded again once; without our d3d11.dll (lost() is
  // called for it) the game goes on without. -> { required, pass }
  async function announce({ ticket, exe, post, repair = null, shaders = null, lost = () => {} }) {
    if (shaders && !fs.existsSync(path.join(path.dirname(exe), 'd3d11.dll'))) { // an antivirus took it: the server would say no every time
      lost();
      shaders = null;
    }
    const answer = await post({ ticket, state: 'start', platform: process.platform, files: process.platform === 'win32' ? await files(exe, shaders) : {} });
    if (!answer) return { required: false, pass: null };
    if (answer.repair && repair) {
      log('The game files are not the ones from the server. Downloading them again...');
      await repair(); // the folder is a new one: without our d3d11.dll
      return announce({ ticket, exe, post });
    }
    if (answer.error) throw new Error(answer.error);
    return { required: answer.required === true, pass: answer.pass || null };
  }

  // Watches a running game and tells the server so until it closes.
  // session: joining.joinGame's. end(text): closes the game, saying why.
  function protect({ session, pass, required, post, end, shaders = null }) {
    const tell = (body) => post(Object.assign({ pass }, body)).catch(() => null);
    let ended = false;
    const finish = (text, body) => {
      if (ended) return;
      ended = true;
      tell(body);
      end(text);
    };
    const watch = start({
      pid: session.pid,
      exe: session.exe,
      shaders,
      onFound: (found) => {
        const finding = { kind: found.kind, detail: found.detail, act: found.act };
        if (found.act) finish(reason(found), { state: 'found', finding });
        else tell({ state: 'on', finding });
      },
      onLost: () => finish('The game closed because its protection was stopped.', { state: 'lost' }),
    });
    watch.ready.then((ok) => {
      if (ok || watch.stopped) return;
      tell({ state: 'off', detail: watch.why });
      if (required) finish(`The game's protection could not start on this PC (${watch.why}).`, { state: 'off', detail: watch.why });
    });
    const beat = setInterval(() => { if (!ended && watch.working()) tell({ state: 'on' }); }, BEAT_MS);
    const over = () => {
      clearInterval(beat);
      watch.stop();
      if (!ended) tell({ state: 'end' });
      ended = true;
    };
    session.exited.then(over, over);
    return watch;
  }

  return { warmUp, files, start, announce, protect, stop: () => { if (helper && helper.process.exitCode === null) helper.process.stdin.end(); helper = null; } };
};
Object.assign(module.exports, { HELPER, judge, judgeSigned, windowsOwn, reason });
