/** One word of a shell command, as the shell would hand it to the program. */
export interface ShellWord {
  /** The word with quotes and backslashes taken off and $HOME-style variables filled in. */
  text: string;
  /** Part of it is only known when the command runs: a variable, `$(…)`, backticks or `$'…'`. */
  dynamic: boolean;
  /** It follows `>`, `>>` or `<`, so it names a file the command writes or reads. */
  redirect: boolean;
  /** It has an unquoted `*`, `?` or `[…]`, so the shell may swap it for matching file names. */
  glob: boolean;
  /** It has an unquoted `{a,b}` or `{1..3}`, which the shell turns into several words. */
  brace: boolean;
  /** Its one `{a,b}` list has no quoted or escaped character in it, so splitting the text on commas matches bash. */
  plainBrace: boolean;
  /** It starts with a written-out, unquoted `NAME=`, so bash treats it as setting a variable rather than as a word. */
  assignment: boolean;
  /** It is one of the words a `{a,b}` list became, so it can't be a keyword or an assignment to bash. */
  fromList?: boolean;
}

/** A here-document waiting for the end of its line: its body lines are data, not commands. */
interface PendingHeredoc {
  delimiter: string;
  /** `<<-` lets the closing line start with tabs. */
  stripTabs: boolean;
  /** A quoted delimiter turns off `$(…)` inside the body. */
  quoted: boolean;
}

/** Variables whose value can't hide a command, filled in so paths built from them can still be checked. */
const KNOWN_VARIABLES: Readonly<Record<string, string>> = { HOME: "~", PWD: ".", USER: "user", TMPDIR: "/tmp" };

/**
 * Splits a command line into the simple commands the shell would run, each as its words. Commands inside `$(…)`,
 * backticks and `<(…)` come out as commands of their own, and the word they sit in is marked dynamic. It reads the
 * command the way bash does closely enough that quoting (`git "push"`, `p''ush`, `\git`) can't change what a check sees.
 * @param command The command line.
 * @returns One list of words per simple command, in no particular order.
 */
export function shellSegments(command: string): ShellWord[][] {
  const segments: ShellWord[][] = [];
  scan(command, segments);
  return segments;
}

/**
 * Reads one stretch of shell text, adding each simple command it finds to segments.
 * @param source The text.
 * @param segments Where finished commands go.
 */
function scan(source: string, segments: ShellWord[][]): void {
  let words: ShellWord[] = [];
  let text = "";
  // The word's characters with every quoted or escaped one replaced by NUL, to find unquoted globs and braces.
  let bare = "";
  // The plain characters at the start of the word, up to the first quoted, escaped or expanded piece.
  let literal = "";
  let mixed = false;
  let dynamic = false;
  let started = false;
  let redirect = false;
  let pending: PendingHeredoc[] = [];
  /** Finishes the word being built, if any. */
  const endWord = (): void => {
    if (started) {
      words.push({
        text,
        dynamic,
        redirect,
        // A `[` with no `]` after it (the `[` and `[[` commands) matches nothing, so bash leaves it as it is.
        glob: /[*?]|\[[^\]]*\]/.test(bare),
        brace: /\{[^}]*(,|\.\.)[^}]*\}/.test(bare),
        plainBrace: bare.length === text.length && /^[^{}]*\{[^{}\0]*,[^{}\0]*\}[^{}]*$/.test(bare),
        // `${x}a=b` or `"a"=b` is a word bash expands and may run, not an assignment.
        assignment: /^[A-Za-z_][A-Za-z0-9_]*=/.test(literal),
      });
      redirect = false;
    }
    text = "";
    bare = "";
    literal = "";
    mixed = false;
    dynamic = false;
    started = false;
  };
  /** Adds quoted, escaped or expanded text to the word. */
  const addQuoted = (piece: string): void => {
    text += piece;
    bare += "\0".repeat(piece.length);
    mixed = true;
  };
  /** Finishes the simple command being built. */
  const endCommand = (): void => {
    endWord();
    if (words.length > 0) {
      segments.push(words);
    }
    words = [];
    redirect = false;
  };
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") {
      if (source[index + 1] !== "\n" && index + 1 < source.length) {
        addQuoted(source[index + 1]);
        started = true;
      }
      index += 2;
    } else if (char === "'") {
      const end = closing(source, "'", index + 1);
      addQuoted(source.slice(index + 1, end));
      started = true;
      index = end + 1;
    } else if (char === '"') {
      index = doubleQuoted(source, index + 1, segments, (piece, isDynamic) => {
        addQuoted(piece);
        dynamic ||= isDynamic;
      });
      started = true;
    } else if (char === "$" || char === "`") {
      const found = expansion(source, index, segments);
      addQuoted(found.text);
      dynamic ||= found.dynamic;
      started = true;
      index = found.end;
    } else if (char === "(" && source[index + 1] === "(" && !started) {
      // `(( … ))` is arithmetic: no command runs inside except `$(…)`, and its `<<` is a shift, not a here-document.
      endCommand();
      const end = matchingParen(source, index);
      scanExpansions(source.slice(index + 2, end), segments);
      index = end + 1;
    } else if ((char === "<" || char === ">") && source[index + 1] === "(") {
      const end = matchingParen(source, index + 1);
      scan(source.slice(index + 2, end), segments);
      dynamic = true;
      mixed = true;
      started = true;
      index = end + 1;
    } else if (char === "<" && source.startsWith("<<", index) && source[index + 2] !== "<") {
      endWord();
      const found = heredocStart(source, index + 2);
      pending.push(found.heredoc);
      index = found.end;
    } else if (char === "<" || char === ">") {
      endWord();
      while (source[index] === "<" || source[index] === ">") {
        index += 1;
      }
      if (source[index] === "&" || source[index] === "|") {
        index += 1;
      }
      redirect = true;
    } else if (char === "#" && !started) {
      const end = source.indexOf("\n", index);
      index = end === -1 ? source.length : end;
    } else if (char === "\n" && pending.length > 0) {
      endCommand();
      index = skipHeredocs(source, index + 1, pending, segments);
      pending = [];
    } else if (char === "\n" || char === ";" || char === "&" || char === "|" || char === "(" || char === ")") {
      endCommand();
      index += 1;
    } else if (/\s/.test(char)) {
      endWord();
      index += 1;
    } else {
      text += char;
      bare += char;
      if (!mixed) {
        literal += char;
      }
      started = true;
      index += 1;
    }
  }
  endCommand();
}

/**
 * Reads a here-document's delimiter after `<<` or `<<-`.
 * @param source The text.
 * @param start Just after `<<`.
 * @returns The here-document waiting for its body, and where reading continues.
 */
function heredocStart(source: string, start: number): { heredoc: PendingHeredoc; end: number } {
  let index = start;
  const stripTabs = source[index] === "-";
  if (stripTabs) {
    index += 1;
  }
  while (source[index] === " " || source[index] === "\t") {
    index += 1;
  }
  let delimiter = "";
  let quoted = false;
  while (index < source.length && !/[\s;|&<>()]/.test(source[index])) {
    const char = source[index];
    if (char === "'" || char === '"') {
      const end = closing(source, char, index + 1);
      delimiter += source.slice(index + 1, end);
      quoted = true;
      index = end + 1;
    } else if (char === "\\") {
      delimiter += source[index + 1] ?? "";
      quoted = true;
      index += 2;
    } else {
      delimiter += char;
      index += 1;
    }
  }
  return { heredoc: { delimiter, stripTabs, quoted }, end: index };
}

/**
 * Skips the bodies of the here-documents started on the line that just ended. Their lines go to a program's
 * standard input, so they aren't commands; `$(…)` and backticks in an unquoted body still run and are read.
 * @param source The text.
 * @param start The first body line.
 * @param pending The here-documents, in the order they were started.
 * @param segments Where commands inside `$(…)` go.
 * @returns Where reading continues, after the last closing line.
 */
function skipHeredocs(source: string, start: number, pending: readonly PendingHeredoc[], segments: ShellWord[][]): number {
  let index = start;
  for (const heredoc of pending) {
    while (index < source.length) {
      const lineEnd = closing(source, "\n", index);
      const line = source.slice(index, lineEnd);
      index = lineEnd + 1;
      if ((heredoc.stripTabs ? line.replace(/^\t+/, "") : line) === heredoc.delimiter) {
        break;
      }
      if (!heredoc.quoted) {
        scanExpansions(line, segments);
      }
    }
  }
  return index;
}

/**
 * Reads the `$(…)` and backtick commands inside text that is otherwise data, such as a here-document line.
 * @param text The text.
 * @param segments Where those commands go.
 */
function scanExpansions(text: string, segments: ShellWord[][]): void {
  let index = 0;
  while (index < text.length) {
    if (text[index] === "\\") {
      index += 2;
    } else if (text[index] === "`" || (text[index] === "$" && text[index + 1] === "(")) {
      index = expansion(text, index, segments).end;
    } else {
      index += 1;
    }
  }
}

/**
 * Reads the inside of a double-quoted string, where only `$`, backticks and a few backslash escapes are special.
 * @param source The text.
 * @param start Just after the opening quote.
 * @param segments Where commands inside `$(…)` go.
 * @param add Receives each piece of the string and whether it's dynamic.
 * @returns Where reading continues, just after the closing quote.
 */
function doubleQuoted(source: string, start: number, segments: ShellWord[][], add: (piece: string, dynamic: boolean) => void): number {
  let index = start;
  while (index < source.length && source[index] !== '"') {
    const char = source[index];
    const next = source[index + 1];
    if (char === "\\" && next !== undefined && '$`"\\\n'.includes(next)) {
      if (next !== "\n") {
        add(next, false);
      }
      index += 2;
    } else if (char === "$" || char === "`") {
      const found = expansion(source, index, segments);
      add(found.text, found.dynamic);
      index = found.end;
    } else {
      add(char, false);
      index += 1;
    }
  }
  return index + 1;
}

/**
 * Reads a `$…` or backtick expansion. Commands inside it are added to segments.
 * @param source The text.
 * @param index Where the `$` or backtick is.
 * @param segments Where commands inside it go.
 * @returns What it stands for when that's known, whether it isn't, and where reading continues.
 */
function expansion(source: string, index: number, segments: ShellWord[][]): { text: string; dynamic: boolean; end: number } {
  if (source[index] === "`") {
    let end = index + 1;
    while (end < source.length && source[end] !== "`") {
      end += source[end] === "\\" ? 2 : 1;
    }
    scan(source.slice(index + 1, end).replace(/\\([`$\\])/g, "$1"), segments);
    return { text: "", dynamic: true, end: end + 1 };
  }
  const next = source[index + 1];
  if (next === "(" && source[index + 2] === "(") {
    // `$(( … ))` is arithmetic; only `$(…)` inside it runs anything.
    const end = matchingParen(source, index + 1);
    scanExpansions(source.slice(index + 3, end), segments);
    return { text: "", dynamic: true, end: end + 1 };
  }
  if (next === "(") {
    const end = matchingParen(source, index + 1);
    scan(source.slice(index + 2, end), segments);
    return { text: "", dynamic: true, end: end + 1 };
  }
  if (next === "{") {
    const end = closing(source, "}", index + 2);
    const inner = source.slice(index + 2, end);
    if (Object.hasOwn(KNOWN_VARIABLES, inner)) {
      return { text: KNOWN_VARIABLES[inner], dynamic: false, end: end + 1 };
    }
    if (/[$`]/.test(inner)) {
      scan(inner, segments);
    }
    return { text: "", dynamic: true, end: end + 1 };
  }
  if (next === "'") {
    let end = index + 2;
    while (end < source.length && source[end] !== "'") {
      end += source[end] === "\\" ? 2 : 1;
    }
    return { text: "", dynamic: true, end: end + 1 };
  }
  if (next === '"') {
    let text = "";
    let dynamic = false;
    const end = doubleQuoted(source, index + 2, segments, (piece, isDynamic) => {
      text += piece;
      dynamic ||= isDynamic;
    });
    return { text, dynamic, end };
  }
  const name = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(source.slice(index + 1));
  if (name) {
    const known = Object.hasOwn(KNOWN_VARIABLES, name[0]);
    return { text: known ? KNOWN_VARIABLES[name[0]] : "", dynamic: !known, end: index + 1 + name[0].length };
  }
  return { text: "$", dynamic: false, end: index + 1 };
}

/**
 * Finds the bracket that closes the one at open, skipping quoted text.
 * @param source The text.
 * @param open Where the `(` is.
 * @returns Where its `)` is, or the end of the text.
 */
function matchingParen(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === "\\") {
      index += 1;
    } else if (char === "'") {
      index = closing(source, "'", index + 1);
    } else if (char === '"') {
      index += 1;
      while (index < source.length && source[index] !== '"') {
        index += source[index] === "\\" ? 2 : 1;
      }
    } else if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return source.length;
}

/**
 * @param source The text.
 * @param mark The closing character.
 * @param from Where to start looking.
 * @returns Where mark next appears, or the end of the text.
 */
function closing(source: string, mark: string, from: number): number {
  const end = source.indexOf(mark, from);
  return end === -1 ? source.length : end;
}
