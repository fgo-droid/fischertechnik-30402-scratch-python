/**
 * CODESYS Educatif — Moteur Structured Text (IEC 61131-3) + POO Niveau 1/2/3
 * Lexer -> Parser -> Compilateur -> Runtime cyclique sécurisé
 * Compatible Navigateur (window.STEngine) et Node.js (module.exports)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.STEngine = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ===========================================================================
  // 1. CONSTANTES & UTILITAIRES
  // ===========================================================================
  const KEYWORDS = new Set([
    "PROGRAM", "END_PROGRAM",
    "FUNCTION", "END_FUNCTION",
    "FUNCTION_BLOCK", "END_FUNCTION_BLOCK",
    "METHOD", "END_METHOD",
    "PROPERTY", "END_PROPERTY", "GET", "END_GET", "SET", "END_SET",
    "INTERFACE", "END_INTERFACE",
    "EXTENDS", "IMPLEMENTS",
    "PUBLIC", "PRIVATE", "PROTECTED", "INTERNAL", "FINAL", "ABSTRACT",
    "TYPE", "END_TYPE", "STRUCT", "END_STRUCT",
    "VAR", "VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT", "VAR_GLOBAL", "VAR_TEMP", "VAR_STAT", "END_VAR",
    "CONSTANT", "RETAIN", "PERSISTENT",
    "ARRAY", "OF",
    "IF", "THEN", "ELSIF", "ELSE", "END_IF",
    "CASE", "END_CASE",
    "FOR", "TO", "BY", "DO", "END_FOR",
    "WHILE", "END_WHILE",
    "REPEAT", "UNTIL", "END_REPEAT",
    "EXIT", "RETURN",
    "AND", "OR", "XOR", "NOT", "MOD",
    "TRUE", "FALSE",
    "THIS", "SUPER"
  ]);

  const SCALAR_TYPES = new Set([
    "BOOL", "INT", "DINT", "SINT", "USINT", "UINT", "UDINT", "BYTE", "WORD", "DWORD",
    "REAL", "LREAL", "TIME", "STRING"
  ]);

  const BUILTIN_FBS = new Set([
    "TON", "TOF", "TP", "CTU", "CTD", "CTUD", "R_TRIG", "F_TRIG", "SR", "RS"
  ]);

  const BUILTIN_CONSTANTS = {
    M_STOP: 0,
    M_GAUCHE: 1,
    M_DROITE: 2,
    M_MARCHE: 2,
    M_FREIN: 3,
    PI: Math.PI
  };

  function U(s) {
    return String(s || "").toUpperCase();
  }

  class STError extends Error {
    constructor(message, pouName = "", section = "", line = 1) {
      super(message);
      this.name = "STError";
      this.pouName = pouName;
      this.section = section;
      this.line = line;
    }
  }

  // Formatage TIME IEC 61131-3 (ms -> T#1s500ms)
  function formatTimeMs(ms) {
    const n = Math.max(0, Math.round(Number(ms) || 0));
    if (n === 0) return "T#0ms";
    const mins = Math.floor(n / 60000);
    const secs = Math.floor((n % 60000) / 1000);
    const rem = n % 1000;
    let out = "T#";
    if (mins > 0) out += mins + "m";
    if (secs > 0) out += secs + "s";
    if (rem > 0 || (mins === 0 && secs === 0)) out += rem + "ms";
    return out;
  }

  function parseTimeLiteral(raw) {
    // ex: T#2s, T#500ms, T#1m30s, TIME#1.5s
    const body = raw.replace(/^TIME#/i, "").replace(/^T#/i, "");
    const re = /(\d+(?:\.\d+)?)(ms|s|m|h|d)/gi;
    let match;
    let totalMs = 0;
    let matchedLen = 0;
    while ((match = re.exec(body)) !== null) {
      const val = parseFloat(match[1]);
      const unit = match[2].toLowerCase();
      matchedLen += match[0].length;
      if (unit === "ms") totalMs += val;
      else if (unit === "s") totalMs += val * 1000;
      else if (unit === "m") totalMs += val * 60000;
      else if (unit === "h") totalMs += val * 3600000;
      else if (unit === "d") totalMs += val * 86400000;
    }
    if (matchedLen === 0) {
      throw new Error(`Durée TIME invalide : "${raw}" (exemples valides : T#500ms, T#2s, T#1m30s)`);
    }
    return Math.round(totalMs);
  }

  // ===========================================================================
  // 2. LEXER (ANALYSEUR LEXICAL)
  // ===========================================================================
  function tokenize(source, pouName = "", section = "") {
    const tokens = [];
    const src = String(source || "");
    let i = 0;
    let line = 1;
    const len = src.length;

    while (i < len) {
      const ch = src[i];

      // Espaces et sauts de ligne
      if (ch === " " || ch === "\t" || ch === "\r") {
        i++;
        continue;
      }
      if (ch === "\n") {
        line++;
        i++;
        continue;
      }

      // Commentaire ligne //
      if (ch === "/" && src[i + 1] === "/") {
        i += 2;
        while (i < len && src[i] !== "\n") i++;
        continue;
      }

      // Commentaire bloc /* ... */
      if (ch === "/" && src[i + 1] === "*") {
        const startLine = line;
        i += 2;
        let closed = false;
        while (i < len) {
          if (src[i] === "\n") line++;
          if (src[i] === "*" && src[i + 1] === "/") {
            i += 2;
            closed = true;
            break;
          }
          i++;
        }
        if (!closed) {
          throw new STError("Commentaire /* ... */ non fermé.", pouName, section, startLine);
        }
        continue;
      }

      // Commentaire bloc IEC (* ... *) (supporte l'imbrication)
      if (ch === "(" && src[i + 1] === "*") {
        const startLine = line;
        let depth = 1;
        i += 2;
        while (i < len && depth > 0) {
          if (src[i] === "\n") line++;
          if (src[i] === "(" && src[i + 1] === "*") {
            depth++;
            i += 2;
          } else if (src[i] === "*" && src[i + 1] === ")") {
            depth--;
            i += 2;
          } else {
            i++;
          }
        }
        if (depth > 0) {
          throw new STError("Commentaire (* ... *) non fermé.", pouName, section, startLine);
        }
        continue;
      }

      // Chaînes de caractères 'abc' ou "abc"
      if (ch === "'" || ch === '"') {
        const quote = ch;
        const startLine = line;
        i++;
        let str = "";
        let closed = false;
        while (i < len) {
          if (src[i] === "\n") line++;
          if (src[i] === "$" && i + 1 < len) {
            const nxt = src[i + 1];
            if (nxt === "N" || nxt === "n") str += "\n";
            else if (nxt === "T" || nxt === "t") str += "\t";
            else str += nxt;
            i += 2;
            continue;
          }
          if (src[i] === quote) {
            i++;
            closed = true;
            break;
          }
          str += src[i++];
        }
        if (!closed) {
          throw new STError("Chaîne de caractères non fermée.", pouName, section, startLine);
        }
        tokens.push({ type: "STRING", value: str, line: startLine });
        continue;
      }

      // Littéral TIME : T#... ou TIME#...
      if ((ch === "T" || ch === "t") && (src[i + 1] === "#" || /^TIME#/i.test(src.slice(i, i + 5)))) {
        const startLine = line;
        const start = i;
        while (i < len && /[A-Za-z0-9#._]/.test(src[i])) i++;
        const raw = src.slice(start, i);
        try {
          const ms = parseTimeLiteral(raw);
          tokens.push({ type: "TIME", value: ms, raw, line: startLine });
        } catch (err) {
          throw new STError(err.message, pouName, section, startLine);
        }
        continue;
      }

      // Nombres (entier, flottant, base 2# / 16# / 8#)
      if (/[0-9]/.test(ch)) {
        const startLine = line;
        const start = i;
        while (i < len && /[0-9_]/.test(src[i])) i++;
        if (src[i] === "#") {
          const base = parseInt(src.slice(start, i).replace(/_/g, ""), 10);
          i++;
          const numStart = i;
          while (i < len && /[0-9A-Fa-f_]/.test(src[i])) i++;
          const digits = src.slice(numStart, i).replace(/_/g, "");
          const val = parseInt(digits, base);
          if (Number.isNaN(val)) {
            throw new STError(`Nombre en base ${base} invalide : ${src.slice(start, i)}`, pouName, section, startLine);
          }
          tokens.push({ type: "INT", value: val, line: startLine });
          continue;
        }
        let isReal = false;
        if (src[i] === "." && src[i + 1] !== "." && /[0-9]/.test(src[i + 1] || "")) {
          isReal = true;
          i++;
          while (i < len && /[0-9_]/.test(src[i])) i++;
        }
        if (src[i] === "e" || src[i] === "E") {
          isReal = true;
          i++;
          if (src[i] === "+" || src[i] === "-") i++;
          while (i < len && /[0-9]/.test(src[i])) i++;
        }
        const rawNum = src.slice(start, i).replace(/_/g, "");
        tokens.push({
          type: isReal ? "REAL" : "INT",
          value: isReal ? parseFloat(rawNum) : parseInt(rawNum, 10),
          line: startLine
        });
        continue;
      }

      // Identifiants & mots-clés
      if (/[A-Za-z_]/.test(ch)) {
        const startLine = line;
        const start = i;
        while (i < len && /[A-Za-z0-9_]/.test(src[i])) i++;
        const raw = src.slice(start, i);
        const upper = raw.toUpperCase();
        if (upper === "TRUE" || upper === "FALSE") {
          tokens.push({ type: "BOOL", value: upper === "TRUE", raw, line: startLine });
        } else if (KEYWORDS.has(upper)) {
          tokens.push({ type: "KW", value: upper, raw, line: startLine });
        } else {
          tokens.push({ type: "IDENT", value: raw, upper, line: startLine });
        }
        continue;
      }

      // Opérateurs 2 caractères
      const two = src.slice(i, i + 2);
      if ([":=", "=>", "<>", "<=", ">=", "..", "**"].includes(two)) {
        tokens.push({ type: "OP", value: two, line });
        i += 2;
        continue;
      }

      // Opérateurs & ponctuation 1 caractère
      if ("+-*/=<>.,:;()[]^&".includes(ch)) {
        if (ch === "&") {
          tokens.push({ type: "KW", value: "AND", raw: "&", line });
        } else {
          tokens.push({ type: "OP", value: ch, line });
        }
        i++;
        continue;
      }

      throw new STError(`Caractère inattendu : "${ch}"`, pouName, section, line);
    }

    tokens.push({ type: "EOF", value: "", line });
    return tokens;
  }

  // ===========================================================================
  // 3. PARSER (DÉCLARATIONS + INSTRUCTIONS + EXPRESSIONS)
  // ===========================================================================
  class Parser {
    constructor(tokens, pouName = "", section = "") {
      this.tokens = tokens;
      this.pos = 0;
      this.pouName = pouName;
      this.section = section;
    }

    cur() {
      return this.tokens[this.pos] || this.tokens[this.tokens.length - 1];
    }

    peek(offset = 1) {
      return this.tokens[this.pos + offset] || this.tokens[this.tokens.length - 1];
    }

    err(msg, tok = null) {
      const t = tok || this.cur();
      return new STError(msg, this.pouName, this.section, t ? t.line : 1);
    }

    isKW(kw) {
      const t = this.cur();
      return t.type === "KW" && t.value === kw;
    }

    isOP(op) {
      const t = this.cur();
      return t.type === "OP" && t.value === op;
    }

    matchKW(kw) {
      if (this.isKW(kw)) {
        return this.tokens[this.pos++];
      }
      return null;
    }

    matchOP(op) {
      if (this.isOP(op)) {
        return this.tokens[this.pos++];
      }
      return null;
    }

    expectKW(kw) {
      const t = this.matchKW(kw);
      if (!t) throw this.err(`Mot-clé "${kw}" attendu (trouvé "${this.cur().raw || this.cur().value || "fin de fichier"}").`);
      return t;
    }

    expectOP(op) {
      const t = this.matchOP(op);
      if (!t) throw this.err(`Symbole "${op}" attendu (trouvé "${this.cur().raw || this.cur().value || "fin de fichier"}").`);
      return t;
    }

    expectIdent(label = "identifiant") {
      const t = this.cur();
      if (t.type === "IDENT") {
        this.pos++;
        return t.value;
      }
      throw this.err(`${label} attendu (trouvé "${t.raw || t.value || "fin"}").`, t);
    }

    // --- Parsing d'une spécification de type ---
    parseTypeSpec() {
      const t = this.cur();
      if (this.matchKW("ARRAY")) {
        this.expectOP("[");
        const dims = [];
        do {
          const loExpr = this.parseExpression();
          this.expectOP("..");
          const hiExpr = this.parseExpression();
          dims.push({ lo: loExpr, hi: hiExpr });
        } while (this.matchOP(","));
        this.expectOP("]");
        this.expectKW("OF");
        const elemType = this.parseTypeSpec();
        return { kind: "ARRAY", dims, elemType };
      }

      if (t.type === "IDENT") {
        this.pos++;
        const name = t.value;
        const upper = t.upper;
        // STRING(80) ou STRING[80]
        if (upper === "STRING" && (this.isOP("(") || this.isOP("["))) {
          const close = this.isOP("(") ? ")" : "]";
          this.pos++;
          this.parseExpression();
          this.expectOP(close);
        }
        return { kind: "NAMED", name, upper };
      }

      throw this.err(`Type attendu (ex: BOOL, INT, TIME, TON, FB_...)`, t);
    }

    // --- Parsing d'une zone de déclarations (en-tête optionnel + blocs VAR) ---
    parseDeclarationSection(expectedKind = null) {
      const header = {
        kind: expectedKind,
        name: null,
        returnType: null,
        extendsName: null,
        implementsList: [],
        access: "PUBLIC"
      };
      const vars = [];
      const structFields = [];

      // En-tête optionnel de POU
      if (this.isKW("PROGRAM")) {
        this.pos++;
        header.kind = "PROGRAM";
        header.name = this.expectIdent("Nom du programme");
      } else if (this.isKW("FUNCTION_BLOCK")) {
        this.pos++;
        header.kind = "FUNCTION_BLOCK";
        if (this.isKW("PUBLIC") || this.isKW("PRIVATE") || this.isKW("ABSTRACT") || this.isKW("FINAL")) {
          header.access = this.tokens[this.pos++].value;
        }
        header.name = this.expectIdent("Nom du Function Block");
        if (this.matchKW("EXTENDS")) {
          header.extendsName = this.expectIdent("Nom du Function Block parent");
        }
        if (this.matchKW("IMPLEMENTS")) {
          do {
            header.implementsList.push(this.expectIdent("Nom d'interface"));
          } while (this.matchOP(","));
        }
      } else if (this.isKW("FUNCTION")) {
        this.pos++;
        header.kind = "FUNCTION";
        header.name = this.expectIdent("Nom de la fonction");
        if (this.matchOP(":")) {
          header.returnType = this.parseTypeSpec();
        }
      } else if (this.isKW("METHOD")) {
        this.pos++;
        header.kind = "METHOD";
        if (this.isKW("PUBLIC") || this.isKW("PRIVATE") || this.isKW("PROTECTED")) {
          header.access = this.tokens[this.pos++].value;
        }
        header.name = this.expectIdent("Nom de la méthode");
        if (this.matchOP(":")) {
          header.returnType = this.parseTypeSpec();
        }
      } else if (this.isKW("PROPERTY")) {
        this.pos++;
        header.kind = "PROPERTY";
        if (this.isKW("PUBLIC") || this.isKW("PRIVATE") || this.isKW("PROTECTED")) {
          header.access = this.tokens[this.pos++].value;
        }
        header.name = this.expectIdent("Nom de la propriété");
        if (this.matchOP(":")) {
          header.returnType = this.parseTypeSpec();
        }
      } else if (this.isKW("INTERFACE")) {
        this.pos++;
        header.kind = "INTERFACE";
        header.name = this.expectIdent("Nom de l'interface");
        if (this.matchKW("EXTENDS")) {
          header.extendsName = this.expectIdent("Nom de l'interface parente");
        }
        // Une interface peut contenir des signatures METHOD / PROPERTY directement
        const itfMethods = [];
        const itfProperties = [];
        while (this.cur().type !== "EOF" && !this.isKW("END_INTERFACE")) {
          if (this.isKW("METHOD")) {
            const mDecl = this.parseDeclarationSection("METHOD");
            itfMethods.push({
              name: mDecl.header.name,
              returnType: mDecl.header.returnType,
              vars: mDecl.vars
            });
            this.matchKW("END_METHOD");
          } else if (this.isKW("PROPERTY")) {
            const pDecl = this.parseDeclarationSection("PROPERTY");
            itfProperties.push({
              name: pDecl.header.name,
              returnType: pDecl.header.returnType
            });
            this.matchKW("END_PROPERTY");
          } else if (this.matchOP(";")) {
            // ignore
          } else {
            throw this.err(`Dans une INTERFACE, seules les déclarations METHOD et PROPERTY sont autorisées.`);
          }
        }
        this.matchKW("END_INTERFACE");
        return { header, vars, structFields, itfMethods, itfProperties };
      } else if (this.isKW("TYPE")) {
        this.pos++;
        header.kind = "STRUCT";
        header.name = this.expectIdent("Nom du type STRUCT");
        this.expectOP(":");
        this.expectKW("STRUCT");
        while (this.cur().type !== "EOF" && !this.isKW("END_STRUCT")) {
          const lineNum = this.cur().line;
          const names = [this.expectIdent("Nom de champ")];
          while (this.matchOP(",")) names.push(this.expectIdent("Nom de champ"));
          this.expectOP(":");
          const typeSpec = this.parseTypeSpec();
          let initExpr = null;
          if (this.matchOP(":=")) {
            initExpr = this.parseInitializer();
          }
          this.expectOP(";");
          for (const n of names) {
            structFields.push({ name: n, upper: U(n), typeSpec, initExpr, line: lineNum });
          }
        }
        this.expectKW("END_STRUCT");
        this.matchOP(";");
        this.matchKW("END_TYPE");
        this.matchOP(";");
        return { header, vars, structFields };
      }

      // Blocs VAR / VAR_INPUT / VAR_OUTPUT / VAR_IN_OUT / VAR_GLOBAL / VAR_TEMP
      const varKinds = new Set(["VAR", "VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT", "VAR_GLOBAL", "VAR_TEMP", "VAR_STAT"]);
      while (this.cur().type !== "EOF") {
        if (this.isKW("END_INTERFACE") || this.isKW("END_METHOD") || this.isKW("END_PROPERTY") ||
            this.isKW("METHOD") || this.isKW("PROPERTY")) {
          break;
        }
        if (this.cur().type === "KW" && varKinds.has(this.cur().value)) {
          const scope = this.tokens[this.pos++].value;
          let isConstant = false;
          let access = scope === "VAR_INPUT" || scope === "VAR_OUTPUT" || scope === "VAR_IN_OUT" ? "PUBLIC" : "PUBLIC";
          // Qualificateurs optionnels (CONSTANT, RETAIN, PUBLIC, PRIVATE, PROTECTED)
          while (this.cur().type === "KW" && ["CONSTANT", "RETAIN", "PERSISTENT", "PUBLIC", "PRIVATE", "PROTECTED"].includes(this.cur().value)) {
            const q = this.tokens[this.pos++].value;
            if (q === "CONSTANT") isConstant = true;
            if (q === "PUBLIC" || q === "PRIVATE" || q === "PROTECTED") access = q;
          }

          while (this.cur().type !== "EOF" && !this.isKW("END_VAR")) {
            const lineNum = this.cur().line;
            const names = [this.expectIdent("Nom de variable")];
            while (this.matchOP(",")) {
              names.push(this.expectIdent("Nom de variable"));
            }
            this.expectOP(":");
            const typeSpec = this.parseTypeSpec();
            let initExpr = null;
            if (this.matchOP(":=")) {
              initExpr = this.parseInitializer();
            }
            this.expectOP(";");
            for (const n of names) {
              vars.push({
                name: n,
                upper: U(n),
                scope,
                access,
                isConstant,
                typeSpec,
                initExpr,
                line: lineNum
              });
            }
          }
          this.expectKW("END_VAR");
        } else if (this.matchOP(";")) {
          // point-virgule isolé toléré
        } else {
          throw this.err(`Bloc VAR attendu dans les déclarations (trouvé "${this.cur().raw || this.cur().value}").`);
        }
      }

      return { header, vars, structFields };
    }

    parseInitializer() {
      if (this.matchOP("[")) {
        const items = [];
        if (!this.isOP("]")) {
          do {
            items.push(this.parseInitializer());
          } while (this.matchOP(","));
        }
        this.expectOP("]");
        return { kind: "ARRAY_INIT", items };
      }
      if (this.isOP("(") && this.peek(1).type === "IDENT" && this.peek(2).type === "OP" && this.peek(2).value === ":=") {
        this.pos++; // (
        const pairs = [];
        do {
          const key = this.expectIdent("Nom de champ");
          this.expectOP(":=");
          const val = this.parseInitializer();
          pairs.push({ key, upper: U(key), val });
        } while (this.matchOP(","));
        this.expectOP(")");
        return { kind: "STRUCT_INIT", pairs };
      }
      return this.parseExpression();
    }

    // --- Parsing du corps d'instructions ---
    parseStatementList(stopKeywords = new Set()) {
      const stmts = [];
      while (this.cur().type !== "EOF") {
        if (this.cur().type === "KW" && stopKeywords.has(this.cur().value)) {
          break;
        }
        if (this.matchOP(";")) continue;
        stmts.push(this.parseStatement());
      }
      return stmts;
    }

    parseStatement() {
      const t = this.cur();

      if (this.isKW("IF")) return this.parseIf();
      if (this.isKW("CASE")) return this.parseCase();
      if (this.isKW("FOR")) return this.parseFor();
      if (this.isKW("WHILE")) return this.parseWhile();
      if (this.isKW("REPEAT")) return this.parseRepeat();
      if (this.matchKW("EXIT")) {
        this.matchOP(";");
        return { kind: "EXIT", line: t.line };
      }
      if (this.matchKW("RETURN")) {
        let value = null;
        if (!this.isOP(";") && this.cur().type !== "EOF" && !this.isKW("END_IF") && !this.isKW("ELSE") && !this.isKW("ELSIF")) {
          value = this.parseExpression();
        }
        this.matchOP(";");
        return { kind: "RETURN", value, line: t.line };
      }

      // Affectation ou appel (FB / Méthode / Fonction / SUPER^)
      const expr = this.parsePostfix();
      if (this.matchOP(":=")) {
        const value = this.parseExpression();
        this.expectOP(";");
        return { kind: "ASSIGN", target: expr, value, line: t.line };
      }
      if (expr.kind === "CALL") {
        this.expectOP(";");
        return { kind: "CALL_STMT", call: expr, line: t.line };
      }

      throw this.err(`Instruction invalide : ":=" ou appel de fonction "(...)" attendu.`, t);
    }

    parseIf() {
      const line = this.cur().line;
      this.expectKW("IF");
      const branches = [];
      const cond = this.parseExpression();
      this.expectKW("THEN");
      const stop = new Set(["ELSIF", "ELSE", "END_IF"]);
      const body = this.parseStatementList(stop);
      branches.push({ cond, body });

      while (this.matchKW("ELSIF")) {
        const c = this.parseExpression();
        this.expectKW("THEN");
        const b = this.parseStatementList(stop);
        branches.push({ cond: c, body: b });
      }

      let elseBody = [];
      if (this.matchKW("ELSE")) {
        elseBody = this.parseStatementList(new Set(["END_IF"]));
      }
      this.expectKW("END_IF");
      this.matchOP(";");
      return { kind: "IF", branches, elseBody, line };
    }

    parseCase() {
      const line = this.cur().line;
      this.expectKW("CASE");
      const disc = this.parseExpression();
      this.expectKW("OF");
      const cases = [];
      let elseBody = [];

      while (this.cur().type !== "EOF" && !this.isKW("END_CASE") && !this.isKW("ELSE")) {
        const labels = [];
        do {
          const low = this.parseExpression();
          if (this.matchOP("..")) {
            const high = this.parseExpression();
            labels.push({ range: true, low, high });
          } else {
            labels.push({ range: false, val: low });
          }
        } while (this.matchOP(","));
        this.expectOP(":");

        const body = [];
        while (this.cur().type !== "EOF" && !this.isKW("END_CASE") && !this.isKW("ELSE")) {
          if (this.isCaseLabelAhead()) break;
          if (this.matchOP(";")) continue;
          body.push(this.parseStatement());
        }
        cases.push({ labels, body });
      }

      if (this.matchKW("ELSE")) {
        elseBody = this.parseStatementList(new Set(["END_CASE"]));
      }
      this.expectKW("END_CASE");
      this.matchOP(";");
      return { kind: "CASE", disc, cases, elseBody, line };
    }

    // Détecte si la position courante commence une nouvelle étiquette de CASE (ex: "10:", "1, 2:", "1..5:")
    isCaseLabelAhead() {
      let k = 0;
      const t0 = this.peek(k);
      if (!(t0.type === "INT" || t0.type === "BOOL" || t0.type === "IDENT" || (t0.type === "OP" && t0.value === "-"))) {
        return false;
      }
      // Avance à travers les étiquettes simples séparées par , ou .. jusqu'à trouver : (et non :=)
      let depth = 0;
      while (k < 40) {
        const tk = this.peek(k);
        if (tk.type === "EOF") return false;
        if (tk.type === "OP" && tk.value === "(") depth++;
        else if (tk.type === "OP" && tk.value === ")") depth--;
        else if (depth === 0) {
          if (tk.type === "OP" && tk.value === ":") return true;
          if (tk.type === "OP" && (tk.value === ":=" || tk.value === ";")) return false;
          if (tk.type === "KW" && ["IF", "CASE", "FOR", "WHILE", "REPEAT", "RETURN", "EXIT", "ELSE", "END_CASE", "THEN", "DO"].includes(tk.value)) {
            return false;
          }
        }
        k++;
      }
      return false;
    }

    parseFor() {
      const line = this.cur().line;
      this.expectKW("FOR");
      const varName = this.expectIdent("Variable de boucle FOR");
      this.expectOP(":=");
      const start = this.parseExpression();
      this.expectKW("TO");
      const end = this.parseExpression();
      let step = null;
      if (this.matchKW("BY")) {
        step = this.parseExpression();
      }
      this.expectKW("DO");
      const body = this.parseStatementList(new Set(["END_FOR"]));
      this.expectKW("END_FOR");
      this.matchOP(";");
      return { kind: "FOR", varName, upper: U(varName), start, end, step, body, line };
    }

    parseWhile() {
      const line = this.cur().line;
      this.expectKW("WHILE");
      const cond = this.parseExpression();
      this.expectKW("DO");
      const body = this.parseStatementList(new Set(["END_WHILE"]));
      this.expectKW("END_WHILE");
      this.matchOP(";");
      return { kind: "WHILE", cond, body, line };
    }

    parseRepeat() {
      const line = this.cur().line;
      this.expectKW("REPEAT");
      const body = this.parseStatementList(new Set(["UNTIL"]));
      this.expectKW("UNTIL");
      const cond = this.parseExpression();
      this.expectKW("END_REPEAT");
      this.matchOP(";");
      return { kind: "REPEAT", body, cond, line };
    }

    // --- Expressions par précédence ---
    parseExpression() { return this.parseOr(); }

    parseOr() {
      let left = this.parseXor();
      while (this.matchKW("OR")) {
        const right = this.parseXor();
        left = { kind: "BINOP", op: "OR", left, right, line: left.line };
      }
      return left;
    }

    parseXor() {
      let left = this.parseAnd();
      while (this.matchKW("XOR")) {
        const right = this.parseAnd();
        left = { kind: "BINOP", op: "XOR", left, right, line: left.line };
      }
      return left;
    }

    parseAnd() {
      let left = this.parseEquality();
      while (this.matchKW("AND")) {
        const right = this.parseEquality();
        left = { kind: "BINOP", op: "AND", left, right, line: left.line };
      }
      return left;
    }

    parseEquality() {
      let left = this.parseComparison();
      while (this.isOP("=") || this.isOP("<>")) {
        const op = this.tokens[this.pos++].value;
        const right = this.parseComparison();
        left = { kind: "BINOP", op, left, right, line: left.line };
      }
      return left;
    }

    parseComparison() {
      let left = this.parseAdditive();
      while (this.isOP("<") || this.isOP("<=") || this.isOP(">") || this.isOP(">=")) {
        const op = this.tokens[this.pos++].value;
        const right = this.parseAdditive();
        left = { kind: "BINOP", op, left, right, line: left.line };
      }
      return left;
    }

    parseAdditive() {
      let left = this.parseMultiplicative();
      while (this.isOP("+") || this.isOP("-")) {
        const op = this.tokens[this.pos++].value;
        const right = this.parseMultiplicative();
        left = { kind: "BINOP", op, left, right, line: left.line };
      }
      return left;
    }

    parseMultiplicative() {
      let left = this.parsePower();
      while (this.isOP("*") || this.isOP("/") || this.isKW("MOD")) {
        const tk = this.tokens[this.pos++];
        const right = this.parsePower();
        left = { kind: "BINOP", op: tk.value, left, right, line: left.line };
      }
      return left;
    }

    parsePower() {
      let left = this.parseUnary();
      if (this.matchOP("**")) {
        const right = this.parsePower();
        return { kind: "BINOP", op: "**", left, right, line: left.line };
      }
      return left;
    }

    parseUnary() {
      const t = this.cur();
      if (this.matchKW("NOT")) {
        return { kind: "UNOP", op: "NOT", expr: this.parseUnary(), line: t.line };
      }
      if (this.matchOP("-")) {
        return { kind: "UNOP", op: "-", expr: this.parseUnary(), line: t.line };
      }
      if (this.matchOP("+")) {
        return this.parseUnary();
      }
      return this.parsePostfix();
    }

    parsePostfix() {
      let node = this.parsePrimary();
      while (true) {
        if (this.matchOP("^")) {
          node = { kind: "DEREF", target: node, line: node.line };
        } else if (this.matchOP(".")) {
          const prop = this.expectIdent("Nom de membre après '.'");
          node = { kind: "MEMBER", object: node, prop, upper: U(prop), line: node.line };
        } else if (this.matchOP("[")) {
          const indices = [this.parseExpression()];
          while (this.matchOP(",")) indices.push(this.parseExpression());
          this.expectOP("]");
          node = { kind: "INDEX", object: node, indices, line: node.line };
        } else if (this.matchOP("(")) {
          const args = [];
          if (!this.isOP(")")) {
            do {
              // Argument nommé : nom := expr ou nom => cible (accepte aussi les mots-clés comme SET pour RS)
              if ((this.cur().type === "IDENT" || this.cur().type === "KW") && this.peek(1).type === "OP" && (this.peek(1).value === ":=" || this.peek(1).value === "=>")) {
                const argName = this.tokens[this.pos++].value;
                const dir = this.tokens[this.pos++].value;
                const val = this.parseExpression();
                args.push({ named: true, name: argName, upper: U(argName), dir, value: val });
              } else {
                args.push({ named: false, value: this.parseExpression() });
              }
            } while (this.matchOP(","));
          }
          this.expectOP(")");
          node = { kind: "CALL", callee: node, args, line: node.line };
        } else {
          break;
        }
      }
      return node;
    }

    parsePrimary() {
      const t = this.cur();
      if (t.type === "INT" || t.type === "REAL" || t.type === "BOOL" || t.type === "STRING" || t.type === "TIME") {
        this.pos++;
        return { kind: "LITERAL", litType: t.type, value: t.value, line: t.line };
      }
      if (this.matchKW("THIS")) {
        return { kind: "THIS", line: t.line };
      }
      if (this.matchKW("SUPER")) {
        return { kind: "SUPER", line: t.line };
      }
      if (t.type === "IDENT") {
        this.pos++;
        return { kind: "IDENT", name: t.value, upper: t.upper, line: t.line };
      }
      if (this.matchOP("(")) {
        const expr = this.parseExpression();
        this.expectOP(")");
        return expr;
      }
      throw this.err(`Expression inattendue : "${t.raw || t.value || "fin"}"`, t);
    }
  }

  // ===========================================================================
  // 4. BLOCS FONCTIONNELS STANDARDS IEC 61131-3 (TON, TOF, TP, CTU, R_TRIG...)
  // ===========================================================================
  function createBuiltinFB(typeName) {
    const T = U(typeName);
    const base = { __kind: "builtin_fb", typeName: T, fields: {}, internal: {} };
    switch (T) {
      case "TON":
      case "TOF":
      case "TP":
        base.fields = { IN: false, PT: 0, Q: false, ET: 0 };
        base.fieldTypes = { IN: "BOOL", PT: "TIME", Q: "BOOL", ET: "TIME" };
        base.internal = { active: false, prevIn: false };
        break;
      case "CTU":
        base.fields = { CU: false, RESET: false, PV: 0, Q: false, CV: 0 };
        base.fieldTypes = { CU: "BOOL", RESET: "BOOL", PV: "INT", Q: "BOOL", CV: "INT" };
        base.internal = { prevCu: false };
        break;
      case "CTD":
        base.fields = { CD: false, LOAD: false, PV: 0, Q: false, CV: 0 };
        base.fieldTypes = { CD: "BOOL", LOAD: "BOOL", PV: "INT", Q: "BOOL", CV: "INT" };
        base.internal = { prevCd: false };
        break;
      case "CTUD":
        base.fields = { CU: false, CD: false, RESET: false, LOAD: false, PV: 0, QU: false, QD: false, CV: 0 };
        base.fieldTypes = { CU: "BOOL", CD: "BOOL", RESET: "BOOL", LOAD: "BOOL", PV: "INT", QU: "BOOL", QD: "BOOL", CV: "INT" };
        base.internal = { prevCu: false, prevCd: false };
        break;
      case "R_TRIG":
      case "F_TRIG":
        base.fields = { CLK: false, Q: false };
        base.fieldTypes = { CLK: "BOOL", Q: "BOOL" };
        base.internal = { prevClk: false };
        break;
      case "SR":
        base.fields = { SET1: false, RESET: false, Q1: false };
        base.fieldTypes = { SET1: "BOOL", RESET: "BOOL", Q1: "BOOL" };
        break;
      case "RS":
        base.fields = { SET: false, RESET1: false, Q1: false };
        base.fieldTypes = { SET: "BOOL", RESET1: "BOOL", Q1: "BOOL" };
        break;
      default:
        throw new Error("FB standard inconnu : " + typeName);
    }
    return base;
  }

  function stepBuiltinFB(inst, dtMs) {
    const f = inst.fields;
    const st = inst.internal;
    switch (inst.typeName) {
      case "TON":
        if (!f.IN) {
          f.Q = false;
          f.ET = 0;
        } else {
          if (f.ET < f.PT) {
            f.ET = Math.min(f.PT, f.ET + dtMs);
          }
          f.Q = f.ET >= f.PT;
        }
        break;
      case "TOF":
        if (f.IN) {
          f.Q = true;
          f.ET = 0;
          st.active = true;
        } else if (st.active) {
          f.ET = Math.min(f.PT, f.ET + dtMs);
          if (f.ET >= f.PT) {
            f.Q = false;
            st.active = false;
          } else {
            f.Q = true;
          }
        } else {
          f.Q = false;
        }
        break;
      case "TP":
        if (f.IN && !st.prevIn && !st.active) {
          st.active = true;
          f.Q = true;
          f.ET = 0;
        }
        if (st.active) {
          f.ET = Math.min(f.PT, f.ET + dtMs);
          if (f.ET >= f.PT) {
            st.active = false;
            f.Q = false;
            if (!f.IN) f.ET = 0;
          } else {
            f.Q = true;
          }
        } else if (!f.IN) {
          f.ET = 0;
        }
        st.prevIn = !!f.IN;
        break;
      case "CTU":
        if (f.RESET) {
          f.CV = 0;
        } else if (f.CU && !st.prevCu) {
          f.CV += 1;
        }
        st.prevCu = !!f.CU;
        f.Q = f.CV >= f.PV;
        break;
      case "CTD":
        if (f.LOAD) {
          f.CV = f.PV;
        } else if (f.CD && !st.prevCd) {
          f.CV -= 1;
        }
        st.prevCd = !!f.CD;
        f.Q = f.CV <= 0;
        break;
      case "CTUD":
        if (f.RESET) f.CV = 0;
        else if (f.LOAD) f.CV = f.PV;
        else {
          if (f.CU && !st.prevCu) f.CV += 1;
          if (f.CD && !st.prevCd) f.CV -= 1;
        }
        st.prevCu = !!f.CU;
        st.prevCd = !!f.CD;
        f.QU = f.CV >= f.PV;
        f.QD = f.CV <= 0;
        break;
      case "R_TRIG":
        f.Q = Boolean(f.CLK) && !st.prevClk;
        st.prevClk = Boolean(f.CLK);
        break;
      case "F_TRIG":
        f.Q = !Boolean(f.CLK) && st.prevClk;
        st.prevClk = Boolean(f.CLK);
        break;
      case "SR":
        f.Q1 = Boolean(f.SET1) || (!Boolean(f.RESET) && Boolean(f.Q1));
        break;
      case "RS":
        f.Q1 = !Boolean(f.RESET1) && (Boolean(f.SET) || Boolean(f.Q1));
        break;
    }
  }

  // Fonctions standards IEC 61131-3
  const BUILTIN_FUNCTIONS = {
    ABS: (a) => Math.abs(Number(a[0]) || 0),
    MIN: (a) => Math.min(...a.map(Number)),
    MAX: (a) => Math.max(...a.map(Number)),
    LIMIT: (a) => Math.min(Number(a[2]), Math.max(Number(a[0]), Number(a[1]))),
    SQRT: (a) => Math.sqrt(Math.max(0, Number(a[0]) || 0)),
    SIN: (a) => Math.sin(Number(a[0]) || 0),
    COS: (a) => Math.cos(Number(a[0]) || 0),
    TRUNC: (a) => Math.trunc(Number(a[0]) || 0),
    ROUND: (a) => Math.round(Number(a[0]) || 0),
    SEL: (a) => (a[0] ? a[2] : a[1]),
    MUX: (a) => {
      const k = Math.trunc(Number(a[0]) || 0);
      return a[k + 1] !== undefined ? a[k + 1] : a[1];
    },
    INT_TO_REAL: (a) => Number(a[0]) || 0,
    REAL_TO_INT: (a) => Math.round(Number(a[0]) || 0),
    BOOL_TO_INT: (a) => (a[0] ? 1 : 0),
    INT_TO_BOOL: (a) => Number(a[0]) !== 0,
    TIME_TO_INT: (a) => Math.round(Number(a[0]) || 0),
    INT_TO_TIME: (a) => Math.max(0, Math.round(Number(a[0]) || 0)),
    INT_TO_STRING: (a) => String(Math.round(Number(a[0]) || 0)),
    REAL_TO_STRING: (a) => String(Number(a[0]) || 0),
    BOOL_TO_STRING: (a) => (a[0] ? "TRUE" : "FALSE"),
    TIME_TO_STRING: (a) => formatTimeMs(a[0]),
    CONCAT: (a) => a.map((x) => String(x ?? "")).join(""),
    LEN: (a) => String(a[0] ?? "").length
  };

  // ===========================================================================
  // 5. COMPILATEUR DE PROJET (VALIDATION POUs + HÉRITAGE + INTERFACES)
  // ===========================================================================
  function compileProject(project) {
    const errors = [];
    const compiled = {
      structs: new Map(),      // UPPER -> { name, fields }
      interfaces: new Map(),   // UPPER -> { name, extendsName, methods: Map, properties: Map }
      functions: new Map(),    // UPPER -> { name, returnType, vars, body }
      fbs: new Map(),          // UPPER -> { name, extendsName, implementsList, vars, body, methods: Map, properties: Map, ... }
      gvls: [],                // [{ name, vars }]
      programs: new Map(),     // UPPER -> { name, vars, body }
      mainProgram: null
    };

    const pous = Array.isArray(project.pous) ? project.pous : [];

    // Passe 1 : Parsing de tous les POUs
    for (const pou of pous) {
      try {
        if (pou.kind === "STRUCT") {
          const toks = tokenize(pou.decl, pou.name, "Déclaration");
          const p = new Parser(toks, pou.name, "Déclaration");
          const res = p.parseDeclarationSection("STRUCT");
          const name = res.header.name || pou.name;
          compiled.structs.set(U(name), { name, fields: res.structFields });
        } else if (pou.kind === "INTERFACE") {
          const toks = tokenize(pou.decl, pou.name, "Déclaration");
          const p = new Parser(toks, pou.name, "Déclaration");
          const res = p.parseDeclarationSection("INTERFACE");
          const name = res.header.name || pou.name;
          const methods = new Map();
          const properties = new Map();
          for (const m of (res.itfMethods || [])) methods.set(U(m.name), m);
          for (const pr of (res.itfProperties || [])) properties.set(U(pr.name), pr);
          // Aussi méthodes/propriétés enfants dans l'arbre UI
          for (const m of (pou.methods || [])) {
            const mt = tokenize(m.decl, `${name}.${m.name}`, "Déclaration");
            const mp = new Parser(mt, `${name}.${m.name}`, "Déclaration");
            const mres = mp.parseDeclarationSection("METHOD");
            const mName = mres.header.name || m.name;
            methods.set(U(mName), { name: mName, returnType: mres.header.returnType, vars: mres.vars });
          }
          for (const pr of (pou.properties || [])) {
            const pt = tokenize(pr.decl, `${name}.${pr.name}`, "Déclaration");
            const pp = new Parser(pt, `${name}.${pr.name}`, "Déclaration");
            const pres = pp.parseDeclarationSection("PROPERTY");
            const pName = pres.header.name || pr.name;
            properties.set(U(pName), { name: pName, returnType: pres.header.returnType });
          }
          compiled.interfaces.set(U(name), {
            name,
            extendsName: res.header.extendsName || pou.extends || null,
            methods,
            properties
          });
        } else if (pou.kind === "GVL") {
          const toks = tokenize(pou.decl, pou.name, "Déclaration");
          const p = new Parser(toks, pou.name, "Déclaration");
          const res = p.parseDeclarationSection("GVL");
          compiled.gvls.push({ name: pou.name, vars: res.vars });
        } else if (pou.kind === "FUNCTION") {
          const dToks = tokenize(pou.decl, pou.name, "Déclaration");
          const dp = new Parser(dToks, pou.name, "Déclaration");
          const dRes = dp.parseDeclarationSection("FUNCTION");
          const bToks = tokenize(pou.body, pou.name, "Code ST");
          const bp = new Parser(bToks, pou.name, "Code ST");
          const body = bp.parseStatementList();
          const name = dRes.header.name || pou.name;
          compiled.functions.set(U(name), {
            name,
            returnType: dRes.header.returnType || { kind: "NAMED", name: "INT", upper: "INT" },
            vars: dRes.vars,
            body
          });
        } else if (pou.kind === "FUNCTION_BLOCK") {
          const dToks = tokenize(pou.decl, pou.name, "Déclaration");
          const dp = new Parser(dToks, pou.name, "Déclaration");
          const dRes = dp.parseDeclarationSection("FUNCTION_BLOCK");
          const bToks = tokenize(pou.body, pou.name, "Code ST");
          const bp = new Parser(bToks, pou.name, "Code ST");
          const body = bp.parseStatementList();
          const name = dRes.header.name || pou.name;

          const methods = new Map();
          for (const m of (pou.methods || [])) {
            try {
              const mdToks = tokenize(m.decl, `${name}.${m.name}`, "Déclaration");
              const mdp = new Parser(mdToks, `${name}.${m.name}`, "Déclaration");
              const mdRes = mdp.parseDeclarationSection("METHOD");
              const mbToks = tokenize(m.body, `${name}.${m.name}`, "Code ST");
              const mbp = new Parser(mbToks, `${name}.${m.name}`, "Code ST");
              const mBody = mbp.parseStatementList();
              const mName = mdRes.header.name || m.name;
              methods.set(U(mName), {
                name: mName,
                upper: U(mName),
                ownerFB: U(name),
                access: mdRes.header.access || m.access || "PUBLIC",
                returnType: mdRes.header.returnType || null,
                vars: mdRes.vars,
                body: mBody
              });
            } catch (e) {
              errors.push(e instanceof STError ? e : new STError(e.message, `${name}.${m.name}`, "Méthode", 1));
            }
          }

          const properties = new Map();
          for (const pr of (pou.properties || [])) {
            try {
              const pdToks = tokenize(pr.decl, `${name}.${pr.name}`, "Déclaration");
              const pdp = new Parser(pdToks, `${name}.${pr.name}`, "Déclaration");
              const pdRes = pdp.parseDeclarationSection("PROPERTY");
              const pName = pdRes.header.name || pr.name;
              let getBody = null;
              let setBody = null;
              if (pr.getBody && pr.getBody.trim()) {
                const gt = tokenize(pr.getBody, `${name}.${pName}.GET`, "GET");
                getBody = new Parser(gt, `${name}.${pName}.GET`, "GET").parseStatementList();
              }
              if (pr.setBody && pr.setBody.trim()) {
                const st = tokenize(pr.setBody, `${name}.${pName}.SET`, "SET");
                setBody = new Parser(st, `${name}.${pName}.SET`, "SET").parseStatementList();
              }
              properties.set(U(pName), {
                name: pName,
                upper: U(pName),
                ownerFB: U(name),
                access: pdRes.header.access || pr.access || "PUBLIC",
                returnType: pdRes.header.returnType || { kind: "NAMED", name: "INT", upper: "INT" },
                getBody,
                setBody
              });
            } catch (e) {
              errors.push(e instanceof STError ? e : new STError(e.message, `${name}.${pr.name}`, "Propriété", 1));
            }
          }

          compiled.fbs.set(U(name), {
            name,
            upper: U(name),
            extendsName: dRes.header.extendsName || pou.extends || null,
            implementsList: dRes.header.implementsList.length ? dRes.header.implementsList : (pou.implements || []),
            vars: dRes.vars.map((v) => ({ ...v, ownerFB: U(name) })),
            body,
            methods,
            properties
          });
        } else if (pou.kind === "PROGRAM") {
          const dToks = tokenize(pou.decl, pou.name, "Déclaration");
          const dp = new Parser(dToks, pou.name, "Déclaration");
          const dRes = dp.parseDeclarationSection("PROGRAM");
          const bToks = tokenize(pou.body, pou.name, "Code ST");
          const bp = new Parser(bToks, pou.name, "Code ST");
          const body = bp.parseStatementList();
          const name = dRes.header.name || pou.name;
          const progObj = { name, upper: U(name), vars: dRes.vars, body };
          compiled.programs.set(U(name), progObj);
          if (!compiled.mainProgram || U(name) === "PLC_PRG") {
            compiled.mainProgram = progObj;
          }
        }
      } catch (e) {
        errors.push(e instanceof STError ? e : new STError(e.message, pou.name, "Compilation", 1));
      }
    }

    if (errors.length > 0) {
      return { ok: false, errors, compiled: null };
    }

    if (!compiled.mainProgram) {
      errors.push(new STError("Aucun programme principal (PLC_PRG) trouvé dans le projet.", "Projet", "", 1));
      return { ok: false, errors, compiled: null };
    }

    // Passe 2 : Vérification de l'héritage (EXTENDS) et détection de cycles
    for (const [fbKey, fb] of compiled.fbs.entries()) {
      const visited = new Set([fbKey]);
      let curExt = fb.extendsName;
      while (curExt) {
        const extKey = U(curExt);
        if (!compiled.fbs.has(extKey)) {
          errors.push(new STError(`Le Function Block parent "${curExt}" (EXTENDS) n'existe pas.`, fb.name, "Déclaration", 1));
          break;
        }
        if (visited.has(extKey)) {
          errors.push(new STError(`Héritage circulaire détecté avec "${curExt}".`, fb.name, "Déclaration", 1));
          break;
        }
        visited.add(extKey);
        curExt = compiled.fbs.get(extKey).extendsName;
      }
    }

    // Helper : récupère toutes les méthodes/propriétés héritées d'un FB
    function collectFBHierarchy(fbKey) {
      const chain = [];
      let k = fbKey;
      while (k && compiled.fbs.has(k)) {
        chain.unshift(compiled.fbs.get(k)); // Parent en premier, enfant en dernier
        k = compiled.fbs.get(k).extendsName ? U(compiled.fbs.get(k).extendsName) : null;
      }
      const allMethods = new Map();
      const allProps = new Map();
      const allInterfaces = new Set();
      for (const cls of chain) {
        for (const [mk, mv] of cls.methods.entries()) allMethods.set(mk, mv);
        for (const [pk, pv] of cls.properties.entries()) allProps.set(pk, pv);
        for (const itf of cls.implementsList) allInterfaces.add(U(itf));
      }
      return { chain, allMethods, allProps, allInterfaces };
    }

    // Passe 3 : Vérification des contrats INTERFACE (IMPLEMENTS)
    if (errors.length === 0) {
      for (const [fbKey, fb] of compiled.fbs.entries()) {
        const { allMethods, allProps } = collectFBHierarchy(fbKey);
        for (const itfName of fb.implementsList) {
          const itfKey = U(itfName);
          if (!compiled.interfaces.has(itfKey)) {
            errors.push(new STError(`L'interface "${itfName}" (IMPLEMENTS) n'existe pas.`, fb.name, "Déclaration", 1));
            continue;
          }
          const itf = compiled.interfaces.get(itfKey);
          for (const [mk, reqM] of itf.methods.entries()) {
            const impl = allMethods.get(mk);
            if (!impl) {
              errors.push(new STError(
                `Le Function Block "${fb.name}" implémente "${itf.name}" mais il manque la méthode "${reqM.name}".`,
                fb.name, "Déclaration", 1
              ));
            } else if (impl.access !== "PUBLIC") {
              errors.push(new STError(
                `La méthode "${reqM.name}" de "${fb.name}" doit être PUBLIC pour satisfaire l'interface "${itf.name}".`,
                fb.name, "Déclaration", 1
              ));
            }
          }
          for (const [pk, reqP] of itf.properties.entries()) {
            const impl = allProps.get(pk);
            if (!impl) {
              errors.push(new STError(
                `Le Function Block "${fb.name}" implémente "${itf.name}" mais il manque la propriété "${reqP.name}".`,
                fb.name, "Déclaration", 1
              ));
            }
          }
        }
      }
    }

    if (errors.length > 0) {
      return { ok: false, errors, compiled: null };
    }

    return { ok: true, errors: [], compiled };
  }

  // ===========================================================================
  // 6. RUNTIME CYCLIQUE AUTOMATE (EXÉCUTION + WATCH + ACCÈS HMI)
  // ===========================================================================
  class PLCRuntime {
    constructor(compiled) {
      this.compiled = compiled;
      this.cycleCount = 0;
      this.dtMs = 50;
      this.stepCounter = 0;
      this.maxStepsPerCycle = 8000;
      this.lastError = null;

      // État matériel IO 30 402
      this.io = {
        __kind: "io",
        E1: false, E2: false, E3: false, E4: false, E5: false, E6: false, E7: false, E8: false,
        EX: 500, EY: 500,
        M1: 0, M2: 0, M3: 0, M4: 0
      };

      this.globals = new Map();      // UPPER -> { name, typeSpec, value, isConstant }
      this.programState = new Map(); // UPPER -> { name, typeSpec, value, scope, isConstant }
      this.initialized = false;

      this.reset();
    }

    reset() {
      this.cycleCount = 0;
      this.lastError = null;
      this.globals.clear();
      this.programState.clear();
      this.io.M1 = 0; this.io.M2 = 0; this.io.M3 = 0; this.io.M4 = 0;

      // Initialisation GVL
      for (const gvl of this.compiled.gvls) {
        for (const v of gvl.vars) {
          const val = this.instantiateVar(v, null);
          this.globals.set(v.upper, {
            name: v.name,
            upper: v.upper,
            typeSpec: v.typeSpec,
            isConstant: v.isConstant,
            value: val
          });
        }
      }

      // Initialisation Programme Principal
      const main = this.compiled.mainProgram;
      for (const v of main.vars) {
        const val = this.instantiateVar(v, null);
        this.programState.set(v.upper, {
          name: v.name,
          upper: v.upper,
          scope: v.scope,
          typeSpec: v.typeSpec,
          isConstant: v.isConstant,
          value: val
        });
      }

      // Exécuter FB_INIT sur toutes les instances créées
      this.stepCounter = 0;
      this.runPendingFbInits(this.globals);
      this.runPendingFbInits(this.programState);
      this.initialized = true;
    }

    runPendingFbInits(mapOrObj) {
      const scanVal = (val) => {
        if (!val || typeof val !== "object") return;
        if (val.__kind === "fb") {
          for (const entry of val.fields.values()) {
            scanVal(entry.value);
          }
          const initMethod = this.resolveFBMethod(val.typeKey, "FB_INIT");
          if (initMethod) {
            this.invokeMethod(val, initMethod, [], null);
          }
        } else if (val.__kind === "array") {
          for (const item of val.data) scanVal(item);
        }
      };
      for (const entry of mapOrObj.values()) scanVal(entry.value);
    }

    isSubclassOf(childKey, parentKey) {
      let k = childKey;
      while (k && this.compiled.fbs.has(k)) {
        if (k === parentKey) return true;
        const ext = this.compiled.fbs.get(k).extendsName;
        k = ext ? U(ext) : null;
      }
      return false;
    }

    fbImplementsInterface(fbKey, itfKey) {
      let k = fbKey;
      while (k && this.compiled.fbs.has(k)) {
        const fb = this.compiled.fbs.get(k);
        for (const itf of fb.implementsList) {
          if (U(itf) === itfKey) return true;
        }
        k = fb.extendsName ? U(fb.extendsName) : null;
      }
      return false;
    }

    defaultValueForType(typeSpec, ctx) {
      if (!typeSpec) return 0;
      if (typeSpec.kind === "ARRAY") {
        const dim = typeSpec.dims[0];
        const lo = Math.round(Number(this.evalExpr(dim.lo, ctx)) || 0);
        const hi = Math.round(Number(this.evalExpr(dim.hi, ctx)) || 0);
        const subType = typeSpec.dims.length > 1
          ? { kind: "ARRAY", dims: typeSpec.dims.slice(1), elemType: typeSpec.elemType }
          : typeSpec.elemType;
        const data = [];
        for (let i = lo; i <= hi; i++) {
          data.push(this.defaultValueForType(subType, ctx));
        }
        return { __kind: "array", lo, hi, elemType: subType, data };
      }

      const T = typeSpec.upper;
      if (T === "BOOL") return false;
      if (T === "INT" || T === "DINT" || T === "SINT" || T === "USINT" || T === "UINT" || T === "UDINT" || T === "BYTE" || T === "WORD" || T === "DWORD") return 0;
      if (T === "REAL" || T === "LREAL") return 0.0;
      if (T === "TIME") return 0;
      if (T === "STRING") return "";
      if (BUILTIN_FBS.has(T)) return createBuiltinFB(T);
      if (this.compiled.structs.has(T)) {
        const stDef = this.compiled.structs.get(T);
        const fields = new Map();
        for (const f of stDef.fields) {
          const v = f.initExpr ? this.evalInit(f.initExpr, f.typeSpec, ctx) : this.defaultValueForType(f.typeSpec, ctx);
          fields.set(f.upper, { name: f.name, upper: f.upper, typeSpec: f.typeSpec, value: v });
        }
        return { __kind: "struct", typeName: stDef.name, typeKey: T, fields };
      }
      if (this.compiled.fbs.has(T)) {
        return this.instantiateFB(T, ctx);
      }
      if (this.compiled.interfaces.has(T)) {
        return { __kind: "interface_ref", interfaceKey: T, target: null };
      }
      throw new STError(`Type inconnu : "${typeSpec.name}"`, ctx ? ctx.pouName : "", "Déclaration", 1);
    }

    instantiateFB(fbKey, ctx) {
      const chain = [];
      let k = fbKey;
      while (k && this.compiled.fbs.has(k)) {
        chain.unshift(this.compiled.fbs.get(k));
        k = this.compiled.fbs.get(k).extendsName ? U(this.compiled.fbs.get(k).extendsName) : null;
      }
      const fields = new Map();
      for (const cls of chain) {
        for (const v of cls.vars) {
          const val = this.instantiateVar(v, ctx);
          fields.set(v.upper, {
            name: v.name,
            upper: v.upper,
            scope: v.scope,
            access: v.access,
            ownerFB: cls.upper,
            typeSpec: v.typeSpec,
            isConstant: v.isConstant,
            value: val
          });
        }
      }
      const top = chain[chain.length - 1];
      return {
        __kind: "fb",
        typeName: top.name,
        typeKey: top.upper,
        fields
      };
    }

    instantiateVar(varDecl, ctx) {
      if (varDecl.initExpr) {
        return this.evalInit(varDecl.initExpr, varDecl.typeSpec, ctx);
      }
      return this.defaultValueForType(varDecl.typeSpec, ctx);
    }

    evalInit(initNode, typeSpec, ctx) {
      if (initNode.kind === "ARRAY_INIT" && typeSpec.kind === "ARRAY") {
        const arr = this.defaultValueForType(typeSpec, ctx);
        for (let i = 0; i < Math.min(arr.data.length, initNode.items.length); i++) {
          arr.data[i] = this.evalInit(initNode.items[i], arr.elemType, ctx);
        }
        return arr;
      }
      if (initNode.kind === "STRUCT_INIT") {
        const obj = this.defaultValueForType(typeSpec, ctx);
        if (obj && (obj.__kind === "struct" || obj.__kind === "fb")) {
          for (const pair of initNode.pairs) {
            const entry = obj.fields.get(pair.upper);
            if (entry) {
              entry.value = this.coerceValue(this.evalInit(pair.val, entry.typeSpec, ctx), entry.typeSpec);
            }
          }
        }
        return obj;
      }
      const raw = this.evalExpr(initNode, ctx);
      return this.coerceValue(raw, typeSpec);
    }

    cloneValue(val) {
      if (!val || typeof val !== "object") return val;
      if (val.__kind === "struct") {
        const fields = new Map();
        for (const [k, e] of val.fields.entries()) {
          fields.set(k, { ...e, value: this.cloneValue(e.value) });
        }
        return { __kind: "struct", typeName: val.typeName, typeKey: val.typeKey, fields };
      }
      if (val.__kind === "array") {
        return { ...val, data: val.data.map((x) => this.cloneValue(x)) };
      }
      // Les instances FB et références d'interfaces sont passées par référence
      return val;
    }

    coerceValue(val, typeSpec) {
      if (!typeSpec) return val;
      if (typeSpec.kind === "NAMED") {
        const T = typeSpec.upper;
        if (T === "BOOL") return Boolean(val);
        if (T === "INT" || T === "DINT" || T === "SINT" || T === "USINT" || T === "UINT" || T === "UDINT" || T === "BYTE" || T === "WORD" || T === "DWORD") {
          return Math.trunc(Number(val) || 0);
        }
        if (T === "REAL" || T === "LREAL") return Number(val) || 0;
        if (T === "TIME") return Math.max(0, Math.round(Number(val) || 0));
        if (T === "STRING") return String(val ?? "");
        if (this.compiled.interfaces.has(T)) {
          if (val && val.__kind === "fb") {
            if (!this.fbImplementsInterface(val.typeKey, T)) {
              throw new Error(`L'objet de type "${val.typeName}" n'implémente pas l'interface "${typeSpec.name}".`);
            }
            return { __kind: "interface_ref", interfaceKey: T, target: val };
          }
          if (val && val.__kind === "interface_ref") {
            return { __kind: "interface_ref", interfaceKey: T, target: val.target };
          }
          if (val === null || val === 0) {
            return { __kind: "interface_ref", interfaceKey: T, target: null };
          }
        }
        if (this.compiled.structs.has(T)) {
          return this.cloneValue(val);
        }
      }
      return val;
    }

    // --- Résolution des méthodes / propriétés sur une hiérarchie FB ---
    resolveFBMethod(fbKey, methodUpper, startAtParent = false) {
      let k = fbKey;
      if (startAtParent && k && this.compiled.fbs.has(k)) {
        const ext = this.compiled.fbs.get(k).extendsName;
        k = ext ? U(ext) : null;
      }
      while (k && this.compiled.fbs.has(k)) {
        const fb = this.compiled.fbs.get(k);
        if (fb.methods.has(methodUpper)) {
          return fb.methods.get(methodUpper);
        }
        k = fb.extendsName ? U(fb.extendsName) : null;
      }
      return null;
    }

    resolveFBProperty(fbKey, propUpper, startAtParent = false) {
      let k = fbKey;
      if (startAtParent && k && this.compiled.fbs.has(k)) {
        const ext = this.compiled.fbs.get(k).extendsName;
        k = ext ? U(ext) : null;
      }
      while (k && this.compiled.fbs.has(k)) {
        const fb = this.compiled.fbs.get(k);
        if (fb.properties.has(propUpper)) {
          return fb.properties.get(propUpper);
        }
        k = fb.extendsName ? U(fb.extendsName) : null;
      }
      return null;
    }

    checkAccess(access, ownerFBKey, callerFBKey, memberName, line, pouName) {
      if (access === "PUBLIC") return;
      if (access === "PRIVATE") {
        if (callerFBKey !== ownerFBKey) {
          throw new STError(
            `Accès refusé : "${memberName}" est PRIVATE (accessible uniquement à l'intérieur de sa classe).`,
            pouName, "Exécution", line
          );
        }
      } else if (access === "PROTECTED") {
        if (!callerFBKey || !this.isSubclassOf(callerFBKey, ownerFBKey)) {
          throw new STError(
            `Accès refusé : "${memberName}" est PROTECTED (accessible uniquement dans la classe ou ses classes filles EXTENDS).`,
            pouName, "Exécution", line
          );
        }
      }
    }

    // --- Cycle automate (Scan Cycle) ---
    stepCycle(dtMs = 50) {
      this.dtMs = Math.max(1, Number(dtMs) || 50);
      this.stepCounter = 0;
      this.lastError = null;
      const main = this.compiled.mainProgram;
      const ctx = {
        pouName: main.name,
        locals: this.programState,
        thisObj: null,
        currentFBKey: null,
        returnVar: null
      };
      try {
        this.execStatements(main.body, ctx);
        this.cycleCount++;
        return { ok: true, cycleCount: this.cycleCount };
      } catch (e) {
        const stErr = e instanceof STError ? e : new STError(e.message, main.name, "Exécution", 1);
        this.lastError = stErr;
        return { ok: false, error: stErr };
      }
    }

    execStatements(stmts, ctx) {
      for (const stmt of stmts) {
        if (++this.stepCounter > this.maxStepsPerCycle) {
          throw new STError(
            `Watchdog déclenché : boucle infinie détectée (> ${this.maxStepsPerCycle} opérations dans un seul cycle).`,
            ctx.pouName, "Exécution", stmt.line
          );
        }
        const sig = this.execStatement(stmt, ctx);
        if (sig) return sig;
      }
      return null;
    }

    execStatement(stmt, ctx) {
      switch (stmt.kind) {
        case "ASSIGN": {
          const val = this.evalExpr(stmt.value, ctx);
          this.assignTarget(stmt.target, val, ctx, stmt.line);
          return null;
        }
        case "CALL_STMT": {
          this.evalCall(stmt.call, ctx);
          return null;
        }
        case "IF": {
          for (const br of stmt.branches) {
            if (Boolean(this.evalExpr(br.cond, ctx))) {
              return this.execStatements(br.body, ctx);
            }
          }
          if (stmt.elseBody.length > 0) {
            return this.execStatements(stmt.elseBody, ctx);
          }
          return null;
        }
        case "CASE": {
          const disc = this.evalExpr(stmt.disc, ctx);
          for (const c of stmt.cases) {
            let matched = false;
            for (const lbl of c.labels) {
              if (lbl.range) {
                const lo = this.evalExpr(lbl.low, ctx);
                const hi = this.evalExpr(lbl.high, ctx);
                if (disc >= lo && disc <= hi) { matched = true; break; }
              } else {
                const v = this.evalExpr(lbl.val, ctx);
                if (disc === v) { matched = true; break; }
              }
            }
            if (matched) {
              return this.execStatements(c.body, ctx);
            }
          }
          if (stmt.elseBody.length > 0) {
            return this.execStatements(stmt.elseBody, ctx);
          }
          return null;
        }
        case "FOR": {
          const startVal = Math.trunc(Number(this.evalExpr(stmt.start, ctx)) || 0);
          const endVal = Math.trunc(Number(this.evalExpr(stmt.end, ctx)) || 0);
          const stepVal = stmt.step ? Math.trunc(Number(this.evalExpr(stmt.step, ctx)) || 1) : 1;
          if (stepVal === 0) {
            throw new STError("Le pas (BY) d'une boucle FOR ne peut pas être 0.", ctx.pouName, "Exécution", stmt.line);
          }
          const targetNode = { kind: "IDENT", name: stmt.varName, upper: stmt.upper, line: stmt.line };
          this.assignTarget(targetNode, startVal, ctx, stmt.line);
          while (true) {
            const curVal = Number(this.evalExpr(targetNode, ctx));
            if (stepVal > 0 ? curVal > endVal : curVal < endVal) break;
            if (++this.stepCounter > this.maxStepsPerCycle) {
              throw new STError("Watchdog : boucle FOR trop longue ou infinie.", ctx.pouName, "Exécution", stmt.line);
            }
            const sig = this.execStatements(stmt.body, ctx);
            if (sig && sig.type === "EXIT") break;
            if (sig && sig.type === "RETURN") return sig;
            this.assignTarget(targetNode, Number(this.evalExpr(targetNode, ctx)) + stepVal, ctx, stmt.line);
          }
          return null;
        }
        case "WHILE": {
          while (Boolean(this.evalExpr(stmt.cond, ctx))) {
            if (++this.stepCounter > this.maxStepsPerCycle) {
              throw new STError("Watchdog : boucle WHILE infinie détectée !", ctx.pouName, "Exécution", stmt.line);
            }
            const sig = this.execStatements(stmt.body, ctx);
            if (sig && sig.type === "EXIT") break;
            if (sig && sig.type === "RETURN") return sig;
          }
          return null;
        }
        case "REPEAT": {
          do {
            if (++this.stepCounter > this.maxStepsPerCycle) {
              throw new STError("Watchdog : boucle REPEAT infinie détectée !", ctx.pouName, "Exécution", stmt.line);
            }
            const sig = this.execStatements(stmt.body, ctx);
            if (sig && sig.type === "EXIT") break;
            if (sig && sig.type === "RETURN") return sig;
          } while (!Boolean(this.evalExpr(stmt.cond, ctx)));
          return null;
        }
        case "EXIT":
          return { type: "EXIT" };
        case "RETURN":
          if (stmt.value !== null && ctx.returnVar) {
            ctx.returnVar.value = this.coerceValue(this.evalExpr(stmt.value, ctx), ctx.returnVar.typeSpec);
          }
          return { type: "RETURN" };
        default:
          throw new STError("Instruction non supportée : " + stmt.kind, ctx.pouName, "Exécution", stmt.line);
      }
    }

    // --- Lecture / Écriture de variables ---
    resolveIdentEntry(upper, ctx, line) {
      if (ctx.returnVar && ctx.returnVar.upper === upper) {
        return { kind: "entry", entry: ctx.returnVar };
      }
      if (ctx.locals && ctx.locals.has(upper)) {
        return { kind: "entry", entry: ctx.locals.get(upper) };
      }
      if (ctx.thisObj && ctx.thisObj.fields.has(upper)) {
        const entry = ctx.thisObj.fields.get(upper);
        this.checkAccess(entry.access, entry.ownerFB, ctx.currentFBKey, entry.name, line, ctx.pouName);
        return { kind: "entry", entry };
      }
      if (ctx.thisObj) {
        const prop = this.resolveFBProperty(ctx.thisObj.typeKey, upper);
        if (prop) {
          this.checkAccess(prop.access, prop.ownerFB, ctx.currentFBKey, prop.name, line, ctx.pouName);
          return { kind: "property", obj: ctx.thisObj, prop };
        }
      }
      if (this.globals.has(upper)) {
        return { kind: "entry", entry: this.globals.get(upper) };
      }
      if (upper === "IO") {
        return { kind: "io", obj: this.io };
      }
      if (Object.prototype.hasOwnProperty.call(BUILTIN_CONSTANTS, upper)) {
        return { kind: "const", value: BUILTIN_CONSTANTS[upper] };
      }
      return null;
    }

    assignTarget(target, rawVal, ctx, line) {
      if (target.kind === "IDENT") {
        const res = this.resolveIdentEntry(target.upper, ctx, line);
        if (!res) {
          throw new STError(`Variable non déclarée : "${target.name}"`, ctx.pouName, "Exécution", line);
        }
        if (res.kind === "const" || (res.kind === "entry" && res.entry.isConstant)) {
          throw new STError(`Impossible de modifier la constante "${target.name}".`, ctx.pouName, "Exécution", line);
        }
        if (res.kind === "property") {
          this.invokePropertySet(res.obj, res.prop, rawVal, ctx, line);
          return;
        }
        if (res.kind === "entry") {
          try {
            res.entry.value = this.coerceValue(rawVal, res.entry.typeSpec);
          } catch (e) {
            throw new STError(e.message, ctx.pouName, "Exécution", line);
          }
          return;
        }
      }

      if (target.kind === "MEMBER") {
        const isSuper = target.object.kind === "SUPER" || (target.object.kind === "DEREF" && target.object.target.kind === "SUPER");
        let obj = isSuper ? ctx.thisObj : this.evalExpr(target.object, ctx);
        if (obj && obj.__kind === "interface_ref") {
          if (!obj.target) throw new STError("Référence d'interface vide (non assignée).", ctx.pouName, "Exécution", line);
          obj = obj.target;
        }
        if (obj && obj.__kind === "io") {
          const p = target.upper;
          if (/^M[1-4]$/.test(p)) {
            let code = 0;
            if (typeof rawVal === "boolean") code = rawVal ? 2 : 0;
            else code = Math.max(0, Math.min(3, Math.trunc(Number(rawVal) || 0)));
            this.io[p] = code;
            return;
          }
          if (/^E[1-8]$/.test(p) || p === "EX" || p === "EY") {
            throw new STError(`"${p}" est une entrée capteur (lecture seule depuis l'automate).`, ctx.pouName, "Exécution", line);
          }
          throw new STError(`Entrée/Sortie inconnue sur IO : "${target.prop}" (attendu E1..E8, EX, EY, M1..M4).`, ctx.pouName, "Exécution", line);
        }
        if (obj && obj.__kind === "builtin_fb") {
          const p = target.upper;
          if (!(p in obj.fields)) {
            throw new STError(`Champ inconnu "${target.prop}" sur ${obj.typeName}.`, ctx.pouName, "Exécution", line);
          }
          const tName = obj.fieldTypes[p];
          obj.fields[p] = this.coerceValue(rawVal, { kind: "NAMED", name: tName, upper: tName });
          return;
        }
        if (obj && obj.__kind === "struct") {
          const entry = obj.fields.get(target.upper);
          if (!entry) throw new STError(`Champ "${target.prop}" inexistant dans la structure "${obj.typeName}".`, ctx.pouName, "Exécution", line);
          entry.value = this.coerceValue(rawVal, entry.typeSpec);
          return;
        }
        if (obj && obj.__kind === "fb") {
          const prop = this.resolveFBProperty(obj.typeKey, target.upper, isSuper);
          if (prop) {
            this.checkAccess(prop.access, prop.ownerFB, ctx.currentFBKey, prop.name, line, ctx.pouName);
            this.invokePropertySet(obj, prop, rawVal, ctx, line);
            return;
          }
          const entry = obj.fields.get(target.upper);
          if (!entry) throw new STError(`Membre "${target.prop}" inexistant dans "${obj.typeName}".`, ctx.pouName, "Exécution", line);
          this.checkAccess(entry.access, entry.ownerFB, ctx.currentFBKey, entry.name, line, ctx.pouName);
          entry.value = this.coerceValue(rawVal, entry.typeSpec);
          return;
        }
        throw new STError(`Impossible d'écrire le champ ".${target.prop}".`, ctx.pouName, "Exécution", line);
      }

      if (target.kind === "INDEX") {
        let arr = this.evalExpr(target.object, ctx);
        for (let d = 0; d < target.indices.length; d++) {
          const idx = Math.trunc(Number(this.evalExpr(target.indices[d], ctx)));
          if (!arr || arr.__kind !== "array") {
            throw new STError("Indexation [...] sur une variable qui n'est pas un tableau ARRAY.", ctx.pouName, "Exécution", line);
          }
          const pos = idx - arr.lo;
          if (pos < 0 || pos >= arr.data.length) {
            throw new STError(`Indice de tableau hors bornes : ${idx} (attendu entre ${arr.lo} et ${arr.hi}).`, ctx.pouName, "Exécution", line);
          }
          if (d === target.indices.length - 1) {
            try {
              arr.data[pos] = this.coerceValue(rawVal, arr.elemType);
            } catch (e) {
              throw new STError(e.message, ctx.pouName, "Exécution", line);
            }
            return;
          }
          arr = arr.data[pos];
        }
      }

      throw new STError("Cible d'affectation invalide.", ctx.pouName, "Exécution", line);
    }

    // --- Évaluation d'expressions ---
    evalExpr(node, ctx) {
      switch (node.kind) {
        case "LITERAL":
          return node.value;
        case "THIS":
          if (!ctx.thisObj) throw new STError("THIS ne peut être utilisé que dans un FUNCTION_BLOCK ou une METHOD.", ctx.pouName, "Exécution", node.line);
          return ctx.thisObj;
        case "SUPER":
          if (!ctx.thisObj) throw new STError("SUPER ne peut être utilisé que dans un FUNCTION_BLOCK dérivé (EXTENDS).", ctx.pouName, "Exécution", node.line);
          return ctx.thisObj;
        case "DEREF":
          return this.evalExpr(node.target, ctx);
        case "IDENT": {
          const res = this.resolveIdentEntry(node.upper, ctx, node.line);
          if (!res) throw new STError(`Variable non déclarée : "${node.name}"`, ctx.pouName, "Exécution", node.line);
          if (res.kind === "io") return res.obj;
          if (res.kind === "const") return res.value;
          if (res.kind === "property") return this.invokePropertyGet(res.obj, res.prop, ctx, node.line);
          return res.entry.value;
        }
        case "UNOP": {
          const v = this.evalExpr(node.expr, ctx);
          if (node.op === "NOT") return !Boolean(v);
          if (node.op === "-") return -Number(v);
          return v;
        }
        case "BINOP": {
          if (node.op === "AND") return Boolean(this.evalExpr(node.left, ctx)) && Boolean(this.evalExpr(node.right, ctx));
          if (node.op === "OR") return Boolean(this.evalExpr(node.left, ctx)) || Boolean(this.evalExpr(node.right, ctx));
          const l = this.evalExpr(node.left, ctx);
          const r = this.evalExpr(node.right, ctx);
          switch (node.op) {
            case "XOR": return Boolean(l) !== Boolean(r);
            case "=": return l === r;
            case "<>": return l !== r;
            case "<": return l < r;
            case "<=": return l <= r;
            case ">": return l > r;
            case ">=": return l >= r;
            case "+": return (typeof l === "string" || typeof r === "string") ? String(l) + String(r) : Number(l) + Number(r);
            case "-": return Number(l) - Number(r);
            case "*": return Number(l) * Number(r);
            case "/":
              if (Number(r) === 0) throw new STError("Division par zéro !", ctx.pouName, "Exécution", node.line);
              return Number(l) / Number(r);
            case "MOD":
              if (Number(r) === 0) throw new STError("Modulo par zéro !", ctx.pouName, "Exécution", node.line);
              return Math.trunc(Number(l)) % Math.trunc(Number(r));
            case "**": return Math.pow(Number(l), Number(r));
          }
          break;
        }
        case "MEMBER": {
          const isSuper = node.object.kind === "SUPER" || (node.object.kind === "DEREF" && node.object.target.kind === "SUPER");
          let obj = isSuper ? ctx.thisObj : this.evalExpr(node.object, ctx);
          if (obj && obj.__kind === "interface_ref") {
            if (!obj.target) throw new STError("Référence d'interface vide (assignez un objet d'abord).", ctx.pouName, "Exécution", node.line);
            obj = obj.target;
          }
          if (obj && obj.__kind === "io") {
            const p = node.upper;
            if (p in this.io && p !== "__kind") return this.io[p];
            throw new STError(`Entrée/Sortie IO inconnue : "${node.prop}"`, ctx.pouName, "Exécution", node.line);
          }
          if (obj && obj.__kind === "builtin_fb") {
            const p = node.upper;
            if (!(p in obj.fields)) throw new STError(`Sortie/Champ "${node.prop}" inconnu sur ${obj.typeName}.`, ctx.pouName, "Exécution", node.line);
            return obj.fields[p];
          }
          if (obj && obj.__kind === "struct") {
            const e = obj.fields.get(node.upper);
            if (!e) throw new STError(`Champ "${node.prop}" inconnu dans "${obj.typeName}".`, ctx.pouName, "Exécution", node.line);
            return e.value;
          }
          if (obj && obj.__kind === "fb") {
            const prop = this.resolveFBProperty(obj.typeKey, node.upper, isSuper);
            if (prop) {
              this.checkAccess(prop.access, prop.ownerFB, ctx.currentFBKey, prop.name, node.line, ctx.pouName);
              return this.invokePropertyGet(obj, prop, ctx, node.line);
            }
            const e = obj.fields.get(node.upper);
            if (!e) throw new STError(`Membre "${node.prop}" inconnu dans "${obj.typeName}".`, ctx.pouName, "Exécution", node.line);
            this.checkAccess(e.access, e.ownerFB, ctx.currentFBKey, e.name, node.line, ctx.pouName);
            return e.value;
          }
          throw new STError(`Impossible d'accéder à ".${node.prop}".`, ctx.pouName, "Exécution", node.line);
        }
        case "INDEX": {
          let arr = this.evalExpr(node.object, ctx);
          for (const idxNode of node.indices) {
            const idx = Math.trunc(Number(this.evalExpr(idxNode, ctx)));
            if (!arr || arr.__kind !== "array") {
              throw new STError("Indexation [...] sur une variable qui n'est pas un tableau ARRAY.", ctx.pouName, "Exécution", node.line);
            }
            const pos = idx - arr.lo;
            if (pos < 0 || pos >= arr.data.length) {
              throw new STError(`Indice de tableau hors bornes : ${idx} (bornes ${arr.lo}..${arr.hi}).`, ctx.pouName, "Exécution", node.line);
            }
            arr = arr.data[pos];
          }
          return arr;
        }
        case "CALL":
          return this.evalCall(node, ctx);
      }
      throw new STError("Expression non gérée : " + node.kind, ctx.pouName, "Exécution", node.line);
    }

    // --- Appels : Fonctions, FB instances, Méthodes, SUPER^() ---
    evalCall(callNode, ctx) {
      const callee = callNode.callee;
      const args = callNode.args;
      const line = callNode.line;

      // 1. Appel SUPER^() -> exécuter le corps du FB parent sur THIS
      if (callee.kind === "SUPER" || (callee.kind === "DEREF" && callee.target.kind === "SUPER")) {
        if (!ctx.thisObj || !ctx.currentFBKey) {
          throw new STError("SUPER^() ne peut être appelé que dans un Function Block dérivé (EXTENDS).", ctx.pouName, "Exécution", line);
        }
        const curDef = this.compiled.fbs.get(ctx.currentFBKey);
        if (!curDef || !curDef.extendsName) {
          throw new STError(`"${curDef ? curDef.name : ""}" n'hérite d'aucune classe parente (EXTENDS).`, ctx.pouName, "Exécution", line);
        }
        const parentKey = U(curDef.extendsName);
        return this.invokeFBBody(ctx.thisObj, parentKey, args, ctx, line);
      }

      // 2. Appel sur membre : obj.Methode(...) ou SUPER^.Methode(...) ou obj.fbInterne(...)
      if (callee.kind === "MEMBER") {
        const isSuper = callee.object.kind === "SUPER" || (callee.object.kind === "DEREF" && callee.object.target.kind === "SUPER");
        let obj = isSuper ? ctx.thisObj : this.evalExpr(callee.object, ctx);
        if (obj && obj.__kind === "interface_ref") {
          if (!obj.target) {
            throw new STError(`Impossible d'appeler ".${callee.prop}()" : la référence d'interface n'est pas assignée.`, ctx.pouName, "Exécution", line);
          }
          obj = obj.target;
        }
        if (obj && obj.__kind === "fb") {
          // Est-ce une méthode ?
          const method = this.resolveFBMethod(obj.typeKey, callee.upper, isSuper);
          if (method) {
            this.checkAccess(method.access, method.ownerFB, ctx.currentFBKey, method.name, line, ctx.pouName);
            return this.invokeMethod(obj, method, args, ctx, line);
          }
          // Ou un FB interne (ex: THIS.tempo(IN := ...)) ?
          const field = obj.fields.get(callee.upper);
          if (field && (field.value && (field.value.__kind === "fb" || field.value.__kind === "builtin_fb"))) {
            this.checkAccess(field.access, field.ownerFB, ctx.currentFBKey, field.name, line, ctx.pouName);
            return this.invokeFBInstance(field.value, args, ctx, line);
          }
          throw new STError(`Méthode "${callee.prop}" introuvable sur "${obj.typeName}".`, ctx.pouName, "Exécution", line);
        }
        throw new STError(`Impossible d'appeler ".${callee.prop}()".`, ctx.pouName, "Exécution", line);
      }

      // 3. Appel par nom direct : Fonction standard, Fonction utilisateur, Méthode de THIS, ou Instance de FB
      if (callee.kind === "IDENT") {
        const nameU = callee.upper;

        // a) Fonction standard IEC
        if (Object.prototype.hasOwnProperty.call(BUILTIN_FUNCTIONS, nameU)) {
          const evalArgs = args.map((a) => this.evalExpr(a.value, ctx));
          return BUILTIN_FUNCTIONS[nameU](evalArgs);
        }

        // b) Fonction utilisateur
        if (this.compiled.functions.has(nameU)) {
          return this.invokeUserFunction(this.compiled.functions.get(nameU), args, ctx, line);
        }

        // c) Méthode du FB courant (appel interne sans THIS.)
        if (ctx.thisObj) {
          const m = this.resolveFBMethod(ctx.thisObj.typeKey, nameU, false);
          if (m) {
            this.checkAccess(m.access, m.ownerFB, ctx.currentFBKey, m.name, line, ctx.pouName);
            return this.invokeMethod(ctx.thisObj, m, args, ctx, line);
          }
        }

        // d) Instance de FB (ex: tempo1(IN := x, PT := T#2s) ou ligneA(...))
        const targetVal = this.evalExpr(callee, ctx);
        if (targetVal && (targetVal.__kind === "fb" || targetVal.__kind === "builtin_fb")) {
          return this.invokeFBInstance(targetVal, args, ctx, line);
        }

        throw new STError(`Fonction ou bloc "${callee.name}" inconnu.`, ctx.pouName, "Exécution", line);
      }

      // 4. Appel d'un élément de tableau de FB : lignes[i](...)
      const targetVal = this.evalExpr(callee, ctx);
      if (targetVal && (targetVal.__kind === "fb" || targetVal.__kind === "builtin_fb")) {
        return this.invokeFBInstance(targetVal, args, ctx, line);
      }

      throw new STError("Appel invalide.", ctx.pouName, "Exécution", line);
    }

    invokeUserFunction(fnDef, args, ctx, line) {
      const locals = new Map();
      const inputVars = [];
      const inOutBindings = [];
      const outBindings = [];

      for (const v of fnDef.vars) {
        const val = this.instantiateVar(v, ctx);
        const entry = { name: v.name, upper: v.upper, scope: v.scope, typeSpec: v.typeSpec, isConstant: v.isConstant, value: val };
        locals.set(v.upper, entry);
        if (v.scope === "VAR_INPUT" || v.scope === "VAR_IN_OUT") inputVars.push(entry);
      }

      let posIdx = 0;
      for (const a of args) {
        if (a.named && a.dir === "=>") {
          const entry = locals.get(a.upper);
          if (entry) outBindings.push({ entry, targetNode: a.value });
        } else if (a.named) {
          const entry = locals.get(a.upper);
          if (!entry) throw new STError(`Paramètre "${a.name}" inconnu dans la fonction "${fnDef.name}".`, ctx.pouName, "Exécution", line);
          entry.value = this.coerceValue(this.evalExpr(a.value, ctx), entry.typeSpec);
          if (entry.scope === "VAR_IN_OUT") inOutBindings.push({ entry, targetNode: a.value });
        } else {
          const entry = inputVars[posIdx++];
          if (!entry) throw new STError(`Trop d'arguments pour la fonction "${fnDef.name}".`, ctx.pouName, "Exécution", line);
          entry.value = this.coerceValue(this.evalExpr(a.value, ctx), entry.typeSpec);
          if (entry.scope === "VAR_IN_OUT") inOutBindings.push({ entry, targetNode: a.value });
        }
      }

      const retVar = {
        name: fnDef.name,
        upper: U(fnDef.name),
        typeSpec: fnDef.returnType,
        isConstant: false,
        value: this.defaultValueForType(fnDef.returnType, ctx)
      };

      const fnCtx = {
        pouName: fnDef.name,
        locals,
        thisObj: null,
        currentFBKey: null,
        returnVar: retVar
      };
      this.execStatements(fnDef.body, fnCtx);

      for (const b of inOutBindings) this.assignTarget(b.targetNode, b.entry.value, ctx, line);
      for (const b of outBindings) this.assignTarget(b.targetNode, b.entry.value, ctx, line);
      return retVar.value;
    }

    invokeFBInstance(inst, args, ctx, line) {
      if (inst.__kind === "builtin_fb") {
        const inputKeys = Object.keys(inst.fields);
        const outBindings = [];
        let posIdx = 0;
        for (const a of args) {
          if (a.named && a.dir === "=>") {
            outBindings.push({ key: a.upper, targetNode: a.value });
          } else if (a.named) {
            if (!(a.upper in inst.fields)) {
              throw new STError(`Paramètre "${a.name}" inexistant sur ${inst.typeName}.`, ctx.pouName, "Exécution", line);
            }
            const tName = inst.fieldTypes[a.upper];
            inst.fields[a.upper] = this.coerceValue(this.evalExpr(a.value, ctx), { kind: "NAMED", name: tName, upper: tName });
          } else {
            const k = inputKeys[posIdx++];
            if (k) {
              const tName = inst.fieldTypes[k];
              inst.fields[k] = this.coerceValue(this.evalExpr(a.value, ctx), { kind: "NAMED", name: tName, upper: tName });
            }
          }
        }
        stepBuiltinFB(inst, this.dtMs);
        for (const b of outBindings) {
          if (b.key in inst.fields) {
            this.assignTarget(b.targetNode, inst.fields[b.key], ctx, line);
          }
        }
        return null;
      }

      return this.invokeFBBody(inst, inst.typeKey, args, ctx, line);
    }

    invokeFBBody(inst, fbKey, args, ctx, line) {
      const fbDef = this.compiled.fbs.get(fbKey);
      const inputEntries = [];
      for (const e of inst.fields.values()) {
        if (e.scope === "VAR_INPUT" || e.scope === "VAR_IN_OUT") inputEntries.push(e);
      }

      const inOutBindings = [];
      const outBindings = [];
      let posIdx = 0;
      for (const a of args) {
        if (a.named && a.dir === "=>") {
          const e = inst.fields.get(a.upper);
          if (!e) throw new STError(`Sortie "${a.name}" inconnue sur "${inst.typeName}".`, ctx.pouName, "Exécution", line);
          outBindings.push({ entry: e, targetNode: a.value });
        } else if (a.named) {
          const e = inst.fields.get(a.upper);
          if (!e) throw new STError(`Entrée "${a.name}" inconnue sur "${inst.typeName}".`, ctx.pouName, "Exécution", line);
          e.value = this.coerceValue(this.evalExpr(a.value, ctx), e.typeSpec);
          if (e.scope === "VAR_IN_OUT") inOutBindings.push({ entry: e, targetNode: a.value });
        } else {
          const e = inputEntries[posIdx++];
          if (!e) throw new STError(`Trop d'arguments pour "${inst.typeName}".`, ctx.pouName, "Exécution", line);
          e.value = this.coerceValue(this.evalExpr(a.value, ctx), e.typeSpec);
          if (e.scope === "VAR_IN_OUT") inOutBindings.push({ entry: e, targetNode: a.value });
        }
      }

      const fbCtx = {
        pouName: fbDef.name,
        locals: new Map(),
        thisObj: inst,
        currentFBKey: fbKey,
        returnVar: null
      };
      this.execStatements(fbDef.body, fbCtx);

      for (const b of inOutBindings) this.assignTarget(b.targetNode, b.entry.value, ctx, line);
      for (const b of outBindings) this.assignTarget(b.targetNode, b.entry.value, ctx, line);
      return null;
    }

    invokeMethod(inst, methodDef, args, ctx, line = 1) {
      const locals = new Map();
      const inputEntries = [];
      const inOutBindings = [];
      const outBindings = [];

      for (const v of methodDef.vars) {
        const val = this.instantiateVar(v, ctx);
        const entry = { name: v.name, upper: v.upper, scope: v.scope, typeSpec: v.typeSpec, isConstant: v.isConstant, value: val };
        locals.set(v.upper, entry);
        if (v.scope === "VAR_INPUT" || v.scope === "VAR_IN_OUT") inputEntries.push(entry);
      }

      let posIdx = 0;
      for (const a of args) {
        if (a.named && a.dir === "=>") {
          const entry = locals.get(a.upper);
          if (entry) outBindings.push({ entry, targetNode: a.value });
        } else if (a.named) {
          const entry = locals.get(a.upper);
          if (!entry) throw new STError(`Paramètre "${a.name}" inconnu dans la méthode "${methodDef.name}".`, ctx ? ctx.pouName : inst.typeName, "Exécution", line);
          entry.value = this.coerceValue(this.evalExpr(a.value, ctx), entry.typeSpec);
          if (entry.scope === "VAR_IN_OUT") inOutBindings.push({ entry, targetNode: a.value });
        } else {
          const entry = inputEntries[posIdx++];
          if (!entry) throw new STError(`Trop d'arguments pour la méthode "${methodDef.name}".`, ctx ? ctx.pouName : inst.typeName, "Exécution", line);
          entry.value = this.coerceValue(this.evalExpr(a.value, ctx), entry.typeSpec);
          if (entry.scope === "VAR_IN_OUT") inOutBindings.push({ entry, targetNode: a.value });
        }
      }

      const retVar = methodDef.returnType ? {
        name: methodDef.name,
        upper: methodDef.upper,
        typeSpec: methodDef.returnType,
        isConstant: false,
        value: this.defaultValueForType(methodDef.returnType, ctx)
      } : null;

      const mCtx = {
        pouName: `${inst.typeName}.${methodDef.name}`,
        locals,
        thisObj: inst,
        currentFBKey: methodDef.ownerFB,
        returnVar: retVar
      };
      this.execStatements(methodDef.body, mCtx);

      if (ctx) {
        for (const b of inOutBindings) this.assignTarget(b.targetNode, b.entry.value, ctx, line);
        for (const b of outBindings) this.assignTarget(b.targetNode, b.entry.value, ctx, line);
      }
      return retVar ? retVar.value : null;
    }

    invokePropertyGet(inst, propDef, ctx, line) {
      if (!propDef.getBody) {
        throw new STError(`La propriété "${propDef.name}" n'a pas d'accesseur GET (écriture seule).`, ctx.pouName, "Exécution", line);
      }
      const retVar = {
        name: propDef.name,
        upper: propDef.upper,
        typeSpec: propDef.returnType,
        isConstant: false,
        value: this.defaultValueForType(propDef.returnType, ctx)
      };
      const pCtx = {
        pouName: `${inst.typeName}.${propDef.name}.GET`,
        locals: new Map(),
        thisObj: inst,
        currentFBKey: propDef.ownerFB,
        returnVar: retVar
      };
      this.execStatements(propDef.getBody, pCtx);
      return retVar.value;
    }

    invokePropertySet(inst, propDef, rawVal, ctx, line) {
      if (!propDef.setBody) {
        throw new STError(`La propriété "${propDef.name}" est en lecture seule (pas d'accesseur SET).`, ctx.pouName, "Exécution", line);
      }
      const inVal = this.coerceValue(rawVal, propDef.returnType);
      const propVar = {
        name: propDef.name,
        upper: propDef.upper,
        typeSpec: propDef.returnType,
        isConstant: false,
        value: inVal
      };
      const pCtx = {
        pouName: `${inst.typeName}.${propDef.name}.SET`,
        locals: new Map(),
        thisObj: inst,
        currentFBKey: propDef.ownerFB,
        returnVar: propVar
      };
      this.execStatements(propDef.setBody, pCtx);
    }

    // --- Accès par chemin pour le Mini-HMI (PLC_Visu) & Online Monitoring ---
    getVarByPath(pathStr) {
      if (!pathStr) return undefined;
      const parts = String(pathStr).trim().split(".");
      if (parts.length === 0) return undefined;

      let idx = 0;
      let cur = null;
      const head = U(parts[0]);
      if (head === "IO") {
        cur = this.io;
        idx = 1;
      } else if (head === "GVL") {
        cur = { __kind: "scope_map", map: this.globals };
        idx = 1;
      } else if (head === U(this.compiled.mainProgram.name) || head === "PLC_PRG") {
        cur = { __kind: "scope_map", map: this.programState };
        idx = 1;
      } else if (this.programState.has(head)) {
        cur = this.programState.get(head).value;
        idx = 1;
      } else if (this.globals.has(head)) {
        cur = this.globals.get(head).value;
        idx = 1;
      } else {
        return undefined;
      }

      while (idx < parts.length) {
        let seg = parts[idx++];
        // Gère l'indexation éventuelle ex: lignes[1]
        const arrMatch = seg.match(/^([A-Za-z_][A-Za-z0-9_]*)\[(\d+)\]$/);
        const keyU = arrMatch ? U(arrMatch[1]) : U(seg);
        const arrIdx = arrMatch ? parseInt(arrMatch[2], 10) : null;

        if (!cur || typeof cur !== "object") return undefined;
        if (cur.__kind === "interface_ref") cur = cur.target;
        if (!cur) return undefined;

        if (cur.__kind === "scope_map") {
          const e = cur.map.get(keyU);
          cur = e ? e.value : undefined;
        } else if (cur.__kind === "io") {
          cur = cur[keyU];
        } else if (cur.__kind === "builtin_fb") {
          cur = cur.fields[keyU];
        } else if (cur.__kind === "fb" || cur.__kind === "struct") {
          const e = cur.fields.get(keyU);
          if (e) {
            cur = e.value;
          } else if (cur.__kind === "fb") {
            const prop = this.resolveFBProperty(cur.typeKey, keyU);
            if (prop && prop.getBody) {
              try {
                cur = this.invokePropertyGet(cur, prop, { pouName: "HMI", currentFBKey: prop.ownerFB }, 1);
              } catch (_) { return undefined; }
            } else {
              return undefined;
            }
          } else {
            return undefined;
          }
        } else {
          return undefined;
        }

        if (arrIdx !== null) {
          if (cur && cur.__kind === "array") {
            cur = cur.data[arrIdx - cur.lo];
          } else {
            return undefined;
          }
        }
      }
      return cur;
    }

    setVarByPath(pathStr, newVal) {
      if (!pathStr) return false;
      const parts = String(pathStr).trim().split(".");
      if (parts.length === 0) return false;

      // Naviguer jusqu'au parent
      const lastSeg = parts[parts.length - 1];
      const lastU = U(lastSeg);
      const head = U(parts[0]);

      if (parts.length === 1) {
        if (this.programState.has(head)) {
          const e = this.programState.get(head);
          e.value = this.coerceValue(newVal, e.typeSpec);
          return true;
        }
        if (this.globals.has(head)) {
          const e = this.globals.get(head);
          e.value = this.coerceValue(newVal, e.typeSpec);
          return true;
        }
        return false;
      }

      if (parts.length === 2 && head === "IO") {
        if (/^E[1-8]$/.test(lastU)) { this.io[lastU] = Boolean(newVal); return true; }
        if (lastU === "EX" || lastU === "EY") { this.io[lastU] = Math.max(0, Math.min(1000, Math.round(Number(newVal) || 0))); return true; }
        if (/^M[1-4]$/.test(lastU)) { this.io[lastU] = typeof newVal === "boolean" ? (newVal ? 2 : 0) : Math.max(0, Math.min(3, Math.trunc(Number(newVal) || 0))); return true; }
        return false;
      }

      if (parts.length === 2 && (head === U(this.compiled.mainProgram.name) || head === "PLC_PRG")) {
        const e = this.programState.get(lastU);
        if (e) { e.value = this.coerceValue(newVal, e.typeSpec); return true; }
        return false;
      }

      if (parts.length === 2 && head === "GVL") {
        const e = this.globals.get(lastU);
        if (e) { e.value = this.coerceValue(newVal, e.typeSpec); return true; }
        return false;
      }

      const parentPath = parts.slice(0, -1).join(".");
      let parent = this.getVarByPath(parentPath);
      if (parent && parent.__kind === "interface_ref") parent = parent.target;
      if (!parent || typeof parent !== "object") return false;

      if (parent.__kind === "fb" || parent.__kind === "struct") {
        const e = parent.fields.get(lastU);
        if (e) { e.value = this.coerceValue(newVal, e.typeSpec); return true; }
        if (parent.__kind === "fb") {
          const prop = this.resolveFBProperty(parent.typeKey, lastU);
          if (prop && prop.setBody) {
            this.invokePropertySet(parent, prop, newVal, { pouName: "HMI", currentFBKey: prop.ownerFB }, 1);
            return true;
          }
        }
      }
      return false;
    }

    // --- Snapshot structuré pour Online Monitoring & Inspecteur Watch ---
    formatValue(val, typeSpec) {
      if (val === undefined) return "—";
      if (val === null) return "NULL";
      if (typeof val === "boolean") return val ? "TRUE" : "FALSE";
      if (typeof val === "number") {
        if (typeSpec && typeSpec.upper === "TIME") return formatTimeMs(val);
        return Number.isInteger(val) ? String(val) : val.toFixed(2);
      }
      if (typeof val === "string") return `'${val}'`;
      if (val.__kind === "builtin_fb") {
        if (val.typeName === "TON" || val.typeName === "TOF" || val.typeName === "TP") {
          return `Q=${val.fields.Q ? "TRUE" : "FALSE"}, ET=${formatTimeMs(val.fields.ET)}`;
        }
        if (val.typeName === "CTU" || val.typeName === "CTD" || val.typeName === "CTUD") {
          return `CV=${val.fields.CV}, Q=${(val.fields.Q ?? val.fields.QU) ? "TRUE" : "FALSE"}`;
        }
        if (val.typeName === "R_TRIG" || val.typeName === "F_TRIG") {
          return `Q=${val.fields.Q ? "TRUE" : "FALSE"}`;
        }
        return `Q1=${val.fields.Q1 ? "TRUE" : "FALSE"}`;
      }
      if (val.__kind === "fb") return `<${val.typeName}>`;
      if (val.__kind === "struct") return `{${val.typeName}}`;
      if (val.__kind === "array") return `[${val.lo}..${val.hi}]`;
      if (val.__kind === "interface_ref") return val.target ? `→ ${val.target.typeName}` : "NULL";
      return String(val);
    }

    buildWatchTree(mapOrObj, prefix = "") {
      const nodes = [];
      const addEntry = (name, val, typeSpec, extra = {}) => {
        const path = prefix ? `${prefix}.${name}` : name;
        const typeLabel = typeSpec
          ? (typeSpec.kind === "ARRAY" ? `ARRAY[${typeSpec.dims.map(() => "..").join(",")}]` : typeSpec.name)
          : (val && val.typeName ? val.typeName : typeof val);
        const node = {
          name,
          path,
          type: typeLabel,
          formatted: this.formatValue(val, typeSpec),
          raw: (val && typeof val === "object") ? null : val,
          access: extra.access || "PUBLIC",
          scope: extra.scope || "",
          children: []
        };
        if (val && typeof val === "object") {
          if (val.__kind === "builtin_fb") {
            for (const [k, v] of Object.entries(val.fields)) {
              const tN = val.fieldTypes[k];
              node.children.push({
                name: k,
                path: `${path}.${k}`,
                type: tN,
                formatted: this.formatValue(v, { kind: "NAMED", name: tN, upper: tN }),
                raw: v,
                children: []
              });
            }
          } else if (val.__kind === "fb" || val.__kind === "struct") {
            for (const e of val.fields.values()) {
              node.children.push(...this.buildWatchTree(new Map([[e.upper, e]]), path));
            }
          } else if (val.__kind === "array") {
            for (let i = 0; i < val.data.length; i++) {
              const idxLabel = `${name}[${val.lo + i}]`;
              const subNodes = this.buildWatchTree(
                new Map([["_", { name: `[${val.lo + i}]`, value: val.data[i], typeSpec: val.elemType }]]),
                path
              );
              if (subNodes[0]) {
                subNodes[0].path = `${path}[${val.lo + i}]`;
                subNodes[0].name = idxLabel;
                node.children.push(subNodes[0]);
              }
            }
          } else if (val.__kind === "interface_ref" && val.target) {
            for (const e of val.target.fields.values()) {
              node.children.push(...this.buildWatchTree(new Map([[e.upper, e]]), path));
            }
          }
        }
        nodes.push(node);
      };

      for (const e of mapOrObj.values()) {
        addEntry(e.name, e.value, e.typeSpec, { access: e.access, scope: e.scope });
      }
      return nodes;
    }

    getWatchSnapshot() {
      return {
        cycleCount: this.cycleCount,
        program: this.buildWatchTree(this.programState, this.compiled.mainProgram.name),
        globals: this.buildWatchTree(this.globals, "GVL"),
        io: { ...this.io }
      };
    }

    // Retourne un dictionnaire plat de toutes les variables bindables pour le configurateur HMI
    listBindablePaths() {
      const paths = [
        "IO.E1", "IO.E2", "IO.E3", "IO.E4", "IO.E5", "IO.E6", "IO.E7", "IO.E8",
        "IO.EX", "IO.EY",
        "IO.M1", "IO.M2", "IO.M3", "IO.M4"
      ];
      const walk = (nodes) => {
        for (const n of nodes) {
          if (n.children.length === 0) paths.push(n.path);
          else walk(n.children);
        }
      };
      const snap = this.getWatchSnapshot();
      walk(snap.program);
      walk(snap.globals);
      return paths;
    }
  }

  return {
    tokenize,
    Parser,
    compileProject,
    PLCRuntime,
    STError,
    formatTimeMs,
    BUILTIN_CONSTANTS
  };
});
