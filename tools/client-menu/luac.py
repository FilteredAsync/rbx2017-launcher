"""A small Lua compiler for the 2017 client's own scripts.

The client has no compiler, only scripts compiled long ago (their format is
below). patch-client-menu.py puts one of ours beside them, written in rows.lua;
this turns it into what the client reads. It knows the plain part of Lua 5.1: no varargs,
no break, no assignment to several places at once except "local a, b = f()".

What the client expects, found by reading its own scripts and checked by
encoding all of them again (patch-client-menu.py does that with the one it
stands in for before it changes a client):

  - a blob is hash XOR ("RSB1", size, LZ4 block), the hash being XXH32 with
    seed 42 and going into byte i as hash[i % 4] + i * 41;
  - an instruction is opcode << 26 | A << 18 | C << 9 | B, or Bx in the low 18
    bits, times KEY; the opcodes are shuffled;
  - CALL, TAILCALL, RETURN, CLOSURE and JMP have their arguments mixed with the
    place they stand at, MOVE carries it in C;
  - the values a closure takes along follow it two to an instruction.

    python luac.py rows.lua rows.bin
"""

import re
import struct
import sys

M = 0xFFFFFFFF
KEY = 2818406973
KEY_BACK = pow(KEY, -1, 1 << 32)

SHUFFLE = (2, 6, 4, 7, 1, 8, 0, 3, 5)
GROUPS = (
    'MOVE LOADK LOADBOOL LOADNIL GETUPVAL GETGLOBAL GETTABLE SETGLOBAL SETUPVAL',
    'SETTABLE NEWTABLE SELF ADD SUB MUL DIV MOD POW',
    'UNM NOT LEN CONCAT JMP EQ LT LE TEST',
    'TESTSET CALL TAILCALL RETURN FORLOOP FORPREP TFORLOOP SETLIST CLOSE',
)
OPS = {}
for group, names in enumerate(GROUPS):
    for place, which in enumerate(SHUFFLE):
        OPS[names.split()[which]] = group * 9 + place
OPS['VARARG'] = 36
OPS['CLOSURE'] = 37
NAMES = {number: name for name, number in OPS.items()}
MIXED = ('CALL', 'TAILCALL', 'RETURN', 'CLOSURE')

# Output bit k of a mixed JMP is the parity of (row k & input).
JUMP_ROWS = (
    0x1055B79E, 0xCF06D8A2, 0x59AFFE38, 0xBF2A4BEE, 0xA5EED8A0, 0x13D7FE3C, 0x25BA4BE6, 0x6216D8B0,
    0x024FFE1C, 0x82324BA6, 0x3A836FAE, 0x4A2927BE, 0xD88DB79E, 0x4D492040, 0xE4B7F71E, 0x247A59A2,
    0xCCB34BA6, 0xC7F16FAE, 0x8C8527BE, 0x4C180000, 0x70380000, 0x0E600000, 0x56A5B79E, 0xA0FED8A2,
    0x7C27FE38, 0x67E7FC71, 0xAE900000, 0x62980000, 0x92880000, 0x29A00000, 0x94600000, 0x48700000,
)
JUMP_BIT = 1 << 28


def jump_mix(x):
    return sum((bin(row & x).count('1') & 1) << k for k, row in enumerate(JUMP_ROWS))


def jump_unmix(y):
    """The low 18 bits that went into a mixed JMP."""
    y ^= jump_mix(JUMP_BIT)
    basis = []
    for bit in range(18):
        value, mask = jump_mix(1 << bit), 1 << bit
        for known, parts in basis:
            if value ^ known < value:
                value, mask = value ^ known, mask ^ parts
        basis = sorted(basis + [(value, mask)], reverse=True)
    x = 0
    for known, parts in basis:
        if y ^ known < y:
            y, x = y ^ known, x ^ parts
    if y:
        raise ValueError('not a jump')
    return x


def unmix(x, pc):
    return ((x * (pc + 0xA1F3D8AF) + 0x263F433D) ^ (x * pc + 0x57ABE461)) & M


def mix(want, pc):
    """The x whose unmix has these low 26 bits: they depend on x from the low end up."""
    x = 0
    for bit in range(26):
        if (unmix(x, pc) ^ want) >> bit & 1:
            x |= 1 << bit
    return x


def encode(insn, pc):
    name = NAMES[insn >> 26]
    if name in MIXED:
        insn = insn & 0xFC000000 | mix(insn & 0x03FFFFFF, pc)
    elif name == 'JMP':
        insn = jump_mix((pc * 0xFFFFD8AF ^ insn) & 0x3FFFF | JUMP_BIT)
    return insn * KEY & M


def decode(word, pc):
    insn = word * KEY_BACK & M
    name = NAMES.get(insn >> 26)
    if name in MIXED:
        insn = insn & 0xFC000000 | unmix(insn, pc) & 0x03FFFFFF
    elif name == 'JMP':
        insn = insn & 0xFC000000 | jump_unmix(insn) ^ (pc * 0xFFFFD8AF & 0x3FFFF)
    return insn


# --- the blob ---------------------------------------------------------------------------


def xxh32(data, seed=42):
    p1, p2, p3, p4, p5 = 2654435761, 2246822519, 3266489917, 668265263, 374761393

    def turn(x, by):
        return (x << by | x >> 32 - by) & M

    at, end = 0, len(data)
    if end >= 16:
        lanes = [(seed + p1 + p2) & M, (seed + p2) & M, seed, (seed - p1) & M]
        while at <= end - 16:
            for i, word in enumerate(struct.unpack_from('<4I', data, at)):
                lanes[i] = turn((lanes[i] + word * p2) & M, 13) * p1 & M
            at += 16
        value = sum(turn(lane, by) for lane, by in zip(lanes, (1, 7, 12, 18))) & M
    else:
        value = (seed + p5) & M
    value = (value + end) & M
    while at + 4 <= end:
        value = turn((value + struct.unpack_from('<I', data, at)[0] * p3) & M, 17) * p4 & M
        at += 4
    for byte in data[at:]:
        value = turn((value + byte * p5) & M, 11) * p1 & M
    for shift, by in ((15, p2), (13, p3), (16, 1)):
        value = (value ^ value >> shift) * by & M
    return value


def wrap(stream):
    """The stream as one LZ4 block without repeats: a little bigger, and simple."""
    length = len(stream)
    block = bytearray([min(length, 15) << 4])
    if length >= 15:
        rest = length - 15
        block += b'\xff' * (rest // 255) + bytes([rest % 255])
    plain = b'RSB1' + struct.pack('<I', length) + bytes(block) + stream
    key = struct.pack('<I', xxh32(plain))
    return bytes(byte ^ (key[i % 4] + i * 41 & 255) for i, byte in enumerate(plain))


def unwrap(blob):
    key = bytes((blob[i] ^ b'RSB1'[i]) - i * 41 & 255 for i in range(4))
    plain = bytes(byte ^ (key[i % 4] + i * 41 & 255) for i, byte in enumerate(blob))
    if xxh32(plain) != struct.unpack('<I', key)[0]:
        raise ValueError('not one of the client\'s scripts')
    size, at, out = struct.unpack_from('<I', plain, 4)[0], 8, bytearray()

    def more(length, at):
        while length >= 15:
            length += plain[at]
            at += 1
            if plain[at - 1] != 255:
                break
        return length, at

    while at < len(plain):
        token = plain[at]
        length, at = more(token >> 4, at + 1)
        out += plain[at:at + length]
        at += length
        if at >= len(plain):
            break
        back = plain[at] | plain[at + 1] << 8
        length, at = more(token & 15, at + 2)
        start = len(out) - back
        for i in range(length + 4):
            out.append(out[start + i])
    if len(out) != size:
        raise ValueError('a script of the wrong size')
    return bytes(out)


# --- reading Lua ------------------------------------------------------------------------

TOKEN = re.compile(r'''
    (?P<space>\s+|--[^\n]*)
  | (?P<number>\d+\.?\d*(?:[eE][+-]?\d+)?)
  | (?P<name>[A-Za-z_]\w*)
  | (?P<string>"(?:[^"\\\n]|\\["\\n])*"|'(?:[^'\\\n]|\\['\\n])*')
  | (?P<sign>\.\.|==|~=|<=|>=|[-+*/%^\#<>=(){}\[\];:,.])
''', re.X)
WORDS = {'and', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'return', 'then', 'true', 'while'}
# How strongly an operator holds on to what is left and right of it.
BINARY = {'or': (1, 1), 'and': (2, 2), '<': (3, 3), '>': (3, 3), '<=': (3, 3), '>=': (3, 3), '~=': (3, 3), '==': (3, 3),
          '..': (5, 4), '+': (6, 6), '-': (6, 6), '*': (7, 7), '/': (7, 7), '%': (7, 7), '^': (10, 9)}
UNARY = 8


class Reader:
    def __init__(self, text, file):
        self.file, self.tokens, self.at = file, [], 0
        at, line = 0, 1
        while at < len(text):
            match = TOKEN.match(text, at)
            if not match:
                raise SyntaxError(f'{file}:{line}: cannot read {text[at:at + 20]!r}')
            kind, value = match.lastgroup, match.group()
            if kind == 'name' and value in WORDS:
                kind = 'word'
            if kind == 'string':
                value = re.sub(r'\\(.)', lambda m: '\n' if m.group(1) == 'n' else m.group(1), value[1:-1])
            if kind != 'space':
                self.tokens.append((kind, value, line))
            line += match.group().count('\n')
            at = match.end()
        self.tokens.append(('end of file', '', line))

    @property
    def line(self):
        return self.tokens[self.at][2]

    def sees(self, *values):
        kind, value, _ = self.tokens[self.at]
        return kind in ('word', 'sign') and value in values

    def take(self, value):
        if self.sees(value):
            self.at += 1
            return True
        return False

    def need(self, value):
        if not self.take(value):
            raise SyntaxError(f'{self.file}:{self.line}: {value!r} expected, not {self.tokens[self.at][1]!r}')

    def name(self):
        kind, value, line = self.tokens[self.at]
        if kind != 'name':
            raise SyntaxError(f'{self.file}:{line}: a name expected, not {value!r}')
        self.at += 1
        return value

    def names(self):
        out = [self.name()]
        while self.take(','):
            out.append(self.name())
        return out

    def block(self):
        out = []
        while not self.sees('end', 'else', 'elseif') and self.tokens[self.at][0] != 'end of file':
            line = self.line
            last = self.sees('return')
            out.append((line, self.statement()))
            self.take(';')
            if last:
                break
        return out

    def statement(self):
        if self.take('return'):
            done = self.sees('end', 'else', 'elseif', ';') or self.tokens[self.at][0] == 'end of file'
            return ('return', None if done else self.expression())
        if self.take('if'):
            parts, other = [], None
            while True:
                test = self.expression()
                self.need('then')
                parts.append((test, self.block()))
                if self.take('elseif'):
                    continue
                if self.take('else'):
                    other = self.block()
                self.need('end')
                return ('if', parts, other)
        if self.take('while'):
            test = self.expression()
            self.need('do')
            body = self.block()
            self.need('end')
            return ('while', test, body)
        if self.take('for'):
            names = self.names()
            if self.take('='):
                values = [self.expression()]
                while self.take(','):
                    values.append(self.expression())
                kind = 'count'
            else:
                self.need('in')
                values, kind = [self.expression()], 'each'
            self.need('do')
            body = self.block()
            self.need('end')
            return (kind, names, values, body)
        if self.take('local'):
            if self.take('function'):
                name = self.name()
                return ('local function', name, self.function())
            names, values = self.names(), []
            if self.take('='):
                values.append(self.expression())
                while self.take(','):
                    values.append(self.expression())
            return ('local', names, values)
        target = self.suffixed()
        if self.take('='):
            if target[0] not in ('name', 'index'):
                raise SyntaxError(f'{self.file}:{self.line}: cannot assign to that')
            return ('set', target, self.expression())
        if target[0] not in ('call', 'method'):
            raise SyntaxError(f'{self.file}:{self.line}: that does nothing')
        return ('do', target)

    def function(self):
        self.need('(')
        names = [] if self.sees(')') else self.names()
        self.need(')')
        body = self.block()
        line = self.line
        self.need('end')
        return ('function', names, body, line)

    def arguments(self):
        if self.tokens[self.at][0] == 'string' or self.sees('{'):
            return [self.simple()]
        self.need('(')
        out = []
        if not self.sees(')'):
            out.append(self.expression())
            while self.take(','):
                out.append(self.expression())
        self.need(')')
        return out

    def suffixed(self):
        if self.take('('):
            value = ('one', self.expression())
            self.need(')')
        else:
            value = ('name', self.name())
        while True:
            line = self.line
            if self.take('.'):
                value = ('index', value, ('constant', self.name()))
            elif self.take('['):
                value = ('index', value, self.expression())
                self.need(']')
            elif self.take(':'):
                name = self.name()
                value = ('method', value, name, self.arguments(), line)
            elif self.sees('(', '{') or self.tokens[self.at][0] == 'string':
                value = ('call', value, self.arguments(), line)
            else:
                return value

    def simple(self):
        kind, value, _ = self.tokens[self.at]
        if kind == 'string':
            self.at += 1
            return ('constant', value)
        if kind == 'number':
            self.at += 1
            return ('constant', float(value))
        for word, constant in (('nil', None), ('true', True), ('false', False)):
            if self.take(word):
                return ('constant', constant)
        if self.take('function'):
            return self.function()
        if self.take('{'):
            items = []
            while not self.sees('}'):
                key = None
                if self.take('['):
                    key = self.expression()
                    self.need(']')
                    self.need('=')
                elif self.tokens[self.at][0] == 'name' and self.tokens[self.at + 1][:2] == ('sign', '='):
                    key = ('constant', self.name())
                    self.need('=')
                items.append((key, self.expression()))
                if not self.take(',') and not self.take(';'):
                    break
            self.need('}')
            return ('table', items)
        return self.suffixed()

    def expression(self, limit=0):
        for sign in ('not', '-', '#'):
            if self.take(sign):
                value = (sign + '1', self.expression(UNARY))
                break
        else:
            value = self.simple()
        while self.tokens[self.at][0] in ('word', 'sign'):
            sign = self.tokens[self.at][1]
            if sign not in BINARY or BINARY[sign][0] <= limit:
                break
            self.at += 1
            value = (sign, value, self.expression(BINARY[sign][1]))
        return value


# --- writing instructions ---------------------------------------------------------------

ARITHMETIC = {'+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '%': 'MOD', '^': 'POW'}
COMPARE = {'==': ('EQ', 1, False), '~=': ('EQ', 0, False), '<': ('LT', 1, False), '<=': ('LE', 1, False), '>': ('LT', 1, True), '>=': ('LE', 1, True)}


class Function:
    def __init__(self, outer, names, file, vararg=False):
        self.outer, self.file, self.vararg = outer, file, vararg
        self.code, self.lines, self.constants, self.inner = [], [], [], []
        self.locals, self.upvalues, self.seen = [], [], []
        self.free, self.most, self.line, self.arguments = 0, 2, 0, len(names)
        for name in names:
            self.local(name, self.take())

    # registers and names

    def take(self, count=1):
        first = self.free
        self.free += count
        self.most = max(self.most, self.free + 1)
        if self.most > 250:
            raise SyntaxError(f'{self.file}:{self.line}: too many values at once')
        return first

    def local(self, name, register):
        self.locals.append([name, register, False, len(self.code)])

    def close(self, count, loop=False):
        """Forgets the locals after the first count; loop: the block runs again."""
        gone = self.locals[count:]
        if loop and any(entry[2] for entry in gone):
            # The client leaves out what follows a CLOSE, so there are two.
            for _ in range(2):
                self.emit('CLOSE', min(entry[1] for entry in gone))
        for name, _, _, since in gone:
            self.seen.append((since, len(self.code), name))
        del self.locals[count:]

    def find(self, name):
        for entry in reversed(self.locals):
            if entry[0] == name:
                return ('local', entry)
        for i, (known, _, _) in enumerate(self.upvalues):
            if known == name:
                return ('upvalue', i)
        if self.outer:
            where, what = self.outer.find(name)
            if where != 'global':
                if where == 'local':
                    what[2] = True
                    what = what[1]
                self.upvalues.append((name, where, what))
                return ('upvalue', len(self.upvalues) - 1)
        return ('global', name)

    # instructions

    def emit(self, name, a=0, b=0, c=0):
        self.code.append(OPS[name] << 26 | a << 18 | c << 9 | b)
        self.lines.append(self.line)
        return len(self.code) - 1

    def emit_wide(self, name, a, bx):
        self.code.append(OPS[name] << 26 | a << 18 | bx)
        self.lines.append(self.line)
        return len(self.code) - 1

    def jump(self, to=None, name='JMP', a=0):
        at = self.emit_wide(name, a, 0)
        if to is not None:
            self.land(at, to)
        return at

    def land(self, at, to=None):
        """The jump at that place goes to another, or to the next instruction."""
        to = len(self.code) if to is None else to
        self.code[at] = self.code[at] & 0xFFFC0000 | to - at - 1 + 131071

    def constant(self, value):
        for i, known in enumerate(self.constants):
            if type(known) is type(value) and known == value:
                return i
        self.constants.append(value)
        return len(self.constants) - 1

    # values

    def operand(self, value):
        """A register or constant to use a value from, without moving it when it can be helped."""
        if value[0] == 'constant':
            number = self.constant(value[1])
            if number < 256:
                return number | 256
        return self.register(value)

    def register(self, value):
        if value[0] == 'name':
            where, what = self.find(value[1])
            if where == 'local':
                return what[1]
        register = self.take()
        self.value(value, register)
        return register

    def value(self, value, to):
        """Puts a value into a register; everything from the next free one on may be used on the way."""
        kind, free = value[0], self.free
        if kind == 'constant':
            constant = value[1]
            if constant is None:
                self.emit('LOADNIL', to, to)
            elif isinstance(constant, bool):
                self.emit('LOADBOOL', to, int(constant))
            else:
                self.emit_wide('LOADK', to, self.constant(constant))
        elif kind == 'name':
            where, what = self.find(value[1])
            if where == 'local':
                if what[1] != to:
                    self.emit('MOVE', to, what[1], (len(self.code) | 1) & 511)
            elif where == 'upvalue':
                self.emit('GETUPVAL', to, what)
            else:
                self.emit_wide('GETGLOBAL', to, self.constant(what))
        elif kind == 'index':
            table = self.register(value[1])
            self.emit('GETTABLE', to, table, self.operand(value[2]))
        elif kind in ('call', 'method'):
            first = self.call(value, 1)
            if first != to:
                self.emit('MOVE', to, first, (len(self.code) | 1) & 511)
        elif kind == 'one':
            self.value(value[1], to)
        elif kind == 'function':
            self.closure(value, to)
        elif kind == 'table':
            self.table(value[1], to)
        elif kind in ('not1', '-1', '#1'):
            self.emit({'not1': 'NOT', '-1': 'UNM', '#1': 'LEN'}[kind], to, self.register(value[1]))
        elif kind == '..':
            parts = [value[1]]
            rest = value[2]
            while rest[0] == '..':
                parts.append(rest[1])
                rest = rest[2]
            first = self.take(len(parts) + 1)
            for i, part in enumerate(parts + [rest]):
                self.value(part, first + i)
            self.emit('CONCAT', to, first, first + len(parts))
        elif kind in ARITHMETIC:
            left = self.operand(value[1])
            self.emit(ARITHMETIC[kind], to, left, self.operand(value[2]))
        elif kind in ('and', 'or'):
            # Worked out in a register of its own: "to" may be a local the right side reads.
            register = self.take()
            self.value(value[1], register)
            self.emit('TEST', register, 0, int(kind == 'or'))
            over = self.jump()
            self.value(value[2], register)
            self.land(over)
            self.emit('MOVE', to, register, (len(self.code) | 1) & 511)
        elif kind in COMPARE:
            self.compare(value, True)
            over = self.jump()
            self.emit('LOADBOOL', to, 0, 1)
            self.land(over)
            self.emit('LOADBOOL', to, 1, 0)
        else:
            raise SyntaxError(f'{self.file}:{self.line}: cannot compile {kind}')
        self.free = free

    def compare(self, value, when):
        """The instruction before a jump that is taken when the comparison is so."""
        name, truth, swap = COMPARE[value[0]]
        left, right = value[1:3] if not swap else (value[2], value[1])
        left = self.operand(left)
        self.emit(name, truth if when else 1 - truth, left, self.operand(right))

    def unless(self, value):
        """Jumps, to be landed, for when a value is false or nil."""
        free = self.free
        if value[0] == 'and':
            return self.unless(value[1]) + self.unless(value[2])
        if value[0] in COMPARE:
            self.compare(value, False)
        elif value[0] == 'not1':
            self.emit('TEST', self.register(value[1]), 0, 1)
        else:
            self.emit('TEST', self.register(value), 0, 0)
        self.free = free
        return [self.jump()]

    def call(self, value, results):
        """Results land in the register this gives back, and after it."""
        first = self.take()
        line = value[-1]
        if value[0] == 'method':
            self.take()
            table = self.register(value[1])
            name = self.constant(value[2])
            if name >= 256:
                raise SyntaxError(f'{self.file}:{line}: too many constants')
            self.emit('SELF', first, table, name | 256)
            self.free = first + 2
        else:
            self.value(value[1], first)
        arguments = value[-2]
        for argument in arguments:
            self.value(argument, self.take())
        self.line = line
        self.emit('CALL', first, self.free - first, results + 1)
        self.free = first
        self.take(max(results, 1))
        return first

    def closure(self, value, to):
        _, names, body, end = value
        inner = Function(self, names, self.file)
        inner.block(body)
        inner.line = end
        inner.finish()
        self.inner.append(inner)
        self.emit_wide('CLOSURE', to, len(self.inner) - 1)
        i = 0
        while i < len(inner.upvalues):
            _, where, what = inner.upvalues[i]
            pair = i + 1 < len(inner.upvalues) and inner.upvalues[i + 1][1] == where
            name = ('MUL' if pair else 'ADD') if where == 'local' else ('DIV' if pair else 'SUB')
            self.emit(name, 0, what, inner.upvalues[i + 1][2] if pair else 0)
            i += 2 if pair else 1

    def table(self, items, to):
        register = self.take()
        plain = [item for key, item in items if key is None]
        if len(plain) > 50:
            raise SyntaxError(f'{self.file}:{self.line}: too long a list')
        self.emit('NEWTABLE', register)
        if plain:
            for item in plain:
                self.value(item, self.take())
            self.emit('SETLIST', register, len(plain), 1)
            self.free = register + 1
        for key, item in items:
            if key is not None:
                free = self.free
                name = self.operand(key)
                self.emit('SETTABLE', register, name, self.operand(item))
                self.free = free
        self.emit('MOVE', to, register, (len(self.code) | 1) & 511)

    # statements

    def block(self, statements, loop=False):
        count, free = len(self.locals), self.free
        for line, statement in statements:
            self.line = line
            self.statement(statement)
        self.close(count, loop)
        self.free = free

    def statement(self, statement):
        kind, free = statement[0], self.free
        if kind == 'local':
            names, values = statement[1:]
            first = self.take(len(names))
            if len(values) == 1 and len(names) > 1 and values[0][0] in ('call', 'method'):
                self.free = first
                self.call(values[0], len(names))
            else:
                if len(values) > len(names):
                    raise SyntaxError(f'{self.file}:{self.line}: more values than names')
                for i in range(len(names)):
                    self.value(values[i] if i < len(values) else ('constant', None), first + i)
            self.free = first + len(names)
            for i, name in enumerate(names):
                self.local(name, first + i)
            return
        if kind == 'local function':
            register = self.take()
            self.local(statement[1], register)
            self.closure(statement[2], register)
            return
        if kind == 'set':
            target, value = statement[1:]
            if target[0] == 'index':
                table = self.register(target[1])
                key = self.operand(target[2])
                self.emit('SETTABLE', table, key, self.operand(value))
            else:
                where, what = self.find(target[1])
                if where == 'local':
                    self.value(value, what[1])
                elif where == 'upvalue':
                    self.emit('SETUPVAL', self.register(value), what)
                else:
                    raise SyntaxError(f'{self.file}:{self.line}: {what} is not a local')
        elif kind == 'do':
            self.call(statement[1], 0)
        elif kind == 'return':
            if statement[1] is None:
                self.emit('RETURN', 0, 1)
            else:
                self.emit('RETURN', self.register(statement[1]), 2)
        elif kind == 'if':
            done, parts, other = [], statement[1], statement[2]
            for i, (test, body) in enumerate(parts):
                skip = self.unless(test)
                self.block(body)
                if i + 1 < len(parts) or other is not None:
                    done.append(self.jump())
                for at in skip:
                    self.land(at)
            if other is not None:
                self.block(other)
            for at in done:
                self.land(at)
        elif kind == 'while':
            again = len(self.code)
            skip = self.unless(statement[1])
            self.block(statement[2], loop=True)
            self.jump(again)
            for at in skip:
                self.land(at)
        elif kind == 'count':
            names, values, body = statement[1:]
            first = self.take(3)
            for i in range(3):
                self.value(values[i] if i < len(values) else ('constant', 1.0), first + i)
            start = self.jump(name='FORPREP', a=first)
            count = len(self.locals)
            self.local(names[0], self.take())
            self.block(body)
            self.close(count, loop=True)
            self.land(start)
            self.jump(start + 1, 'FORLOOP', first)
        elif kind == 'each':
            names, values, body = statement[1:]
            first = self.take(3)
            self.free = first
            self.call(values[0], 3)
            self.free = first + 3
            start = self.jump()
            count = len(self.locals)
            for name in names:
                self.local(name, self.take())
            self.take(3)
            self.free = first + 3 + len(names)
            self.block(body)
            self.close(count, loop=True)
            self.land(start)
            self.emit('TFORLOOP', first, 0, len(names))
            self.jump(start + 1)
        self.free = free

    def finish(self):
        self.close(0)
        self.emit('RETURN', 0, 1)

    # the stream

    def write(self, strings):
        def text(value):
            return strings.setdefault(value.encode(), len(strings) + 1)

        out = [struct.pack('<6I', len(self.inner), len(self.constants), len(self.code), len(self.seen), len(self.lines), len(self.upvalues))]
        out.append(bytes([self.most, 2 if self.vararg else 0, len(self.upvalues), self.arguments]))
        for value in self.constants:
            if isinstance(value, float):
                out.append(b'\x03' + struct.pack('<d', value))
            elif isinstance(value, str):
                out.append(b'\x04' + struct.pack('<I', text(value)))
            else:
                out.append(bytes([0 if value is None else 1 + value]))
        before = 0
        for pc, line in enumerate(self.lines):
            line ^= pc << 8
            out.append(struct.pack('<I', line - before & M))
            before = line
        for since, until, name in self.seen:
            out.append(struct.pack('<3I', since, until, text(name)))
        for name, _, _ in self.upvalues:
            out.append(struct.pack('<I', text(name)))
        for pc, insn in enumerate(self.code):
            out.append(struct.pack('<I', encode(insn, pc)))
        for inner in self.inner:
            out.append(inner.write(strings))
        return b''.join(out)


def compile_lua(text, file='script'):
    reader = Reader(text, file)
    body = reader.block()
    if reader.tokens[reader.at][0] != 'end of file':
        raise SyntaxError(f'{file}:{reader.line}: an "end" too many')
    main = Function(None, [], file, vararg=True)
    main.block(body)
    main.finish()
    strings = {}
    code = main.write(strings)
    table = struct.pack('<I', len(strings)) + b''.join(struct.pack('<I', len(name)) for name in strings) + b''.join(strings)
    return wrap(b'\0' + struct.pack('<I', len(code) + 4) + code + table)


# --- reading compiled scripts -------------------------------------------------------------


def instructions(stream):
    """(pc, word) of every instruction in a stream, function by function."""
    at = 5

    def function(at):
        inner, constants, code, seen, lines, upvalues = struct.unpack_from('<6I', stream, at)
        at += 28
        for _ in range(constants):
            at += {0: 1, 1: 1, 2: 1, 3: 9}.get(stream[at], 5)
        at += 4 * lines + 12 * seen + 4 * upvalues
        out = [(pc, struct.unpack_from('<I', stream, at + pc * 4)[0]) for pc in range(code)]
        at += 4 * code
        for _ in range(inner):
            more, at = function(at)
            out += more
        return out, at

    out, end = function(at)
    if end != struct.unpack_from('<I', stream, 1)[0] + 1:
        raise ValueError('a script that is laid out in another way')
    return out


if __name__ == '__main__':
    if len(sys.argv) == 3:
        with open(sys.argv[1], encoding='utf-8') as source:
            blob = compile_lua(source.read(), sys.argv[1])
        with open(sys.argv[2], 'wb') as out:
            out.write(blob)
        print(f'{len(blob)} bytes')
    else:
        sys.exit(__doc__)
