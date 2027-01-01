; The code patch-client-menu.py puts in place of the client's wait between
; frames. It has these bytes in it already; this is what they were made from:
;   ml /nologo /c /Fl wait.asm      (Visual Studio's 32-bit assembler)
; The 1111.. to 5555.. are addresses the script fills in.
.686
.xmm
.model flat
.code
org 0

; Is it time for the next frame? ecx: the scheduler, on the stack: now, in
; seconds. +10h: when the last frame began, +1D8h: 1 while waiting, +1E0h: 0 to 2.
wait_:
  movsd xmm0, qword ptr [esp+4]
  movapd xmm4, xmm0
  subsd xmm0, qword ptr [ecx+10h]         ; how long the last frame took
  movsd xmm3, qword ptr ds:[11111111h]    ; what the menu wants: minus the seconds between two frames
  movsd xmm2, qword ptr ds:[22222222h]    ; 0.0159
  movmskpd eax, xmm3
  test al, 1
  jz vanilla                              ; nothing asked for
  xorps xmm1, xmm1
  subsd xmm1, xmm3
  comisd xmm2, xmm1
  jbe vanilla                             ; 60 a second, fewer, or not a number
  movsd xmm3, xmm1
  addsd xmm3, qword ptr [ecx+10h]         ; when this frame is due
  movapd xmm5, xmm4
  subsd xmm5, xmm3                        ; how late it is
  mov eax, 0BF400000h                     ; the upper half of -1/2048
  movd xmm2, eax
  psllq xmm2, 32
  comisd xmm2, xmm5                       ; the clock ticks in milliseconds: half of one early is on time
  ja still
  comisd xmm5, xmm1                       ; a whole frame late: count on from now
  ja late
  movapd xmm4, xmm3                       ; else from when it was due, so the rate is right on average
late:
  movsd qword ptr [ecx+10h], xmm4
  mov byte ptr [ecx+1D8h], 0
still:
  ret 8
vanilla:                                  ; as it was: 0.0169, 0.0159, 0.0169 seconds
  mov eax, dword ptr [ecx+1E0h]
  cmp eax, 1
  je short_
  movsd xmm2, qword ptr ds:[33333333h]    ; 0.0169
short_:
  comisd xmm2, xmm0
  ja still
  inc eax
  cmp eax, 3
  jne keep
  xor eax, eax
keep:
  mov dword ptr [ecx+1E0h], eax
  jmp late

; ThrottledJobSleepTime is set. On the stack: the number.
set_:
  movsd xmm0, qword ptr [esp+4]
  mov eax, dword ptr [esp+8]
  test eax, eax
  js rate
  cmp eax, 3FF00000h                      ; 1.0; what lies below is not for us
  jb done
  cvttsd2si eax, xmm0
  mov dword ptr ds:[44444444h], eax       ; a level for the shaders
done:
  ret 8
rate:
  mov ecx, 55555555h                      ; the client's data, near what follows
  movsd qword ptr [ecx+61970h], xmm0
  cmp byte ptr [ecx-11h], 0               ; FFlagTaskSchedulerUseMk2: the other scheduler
  je done                                 ; does not ask wait_, it keeps the time between
  mulsd xmm0, qword ptr [ecx-7D6390h]     ; two frames itself, in nanoseconds
  cvttsd2si eax, xmm0
  neg eax
  cmp eax, 0FE502Ah                       ; at least 60 a second
  ja done
  mov ecx, dword ptr [ecx+7Ch]
  mov dword ptr [ecx+208h], eax
  jmp done
END
