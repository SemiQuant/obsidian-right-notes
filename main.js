// Right Notes: a note written between ⇥ and ⇤ is drawn in a column on the
// right, level with the spot it was inserted. In the editor each note is a
// small text box you click to edit; Enter makes a new line (saved as <br>).
// Plain text in the file, so it still reads fine without the plugin.
const { Plugin, MarkdownView, PluginSettingTab, Setting, Notice } = require("obsidian");
const { ViewPlugin, Decoration, EditorView, WidgetType } = require("@codemirror/view");
const { Prec } = require("@codemirror/state");

const OPEN = "\u21E5"; // ⇥
const CLOSE = "\u21E4"; // ⇤
const DEFAULTS = { width: 220, gap: 24 };

const decode = (s) => s.replace(/<br\s*\/?>/gi, "\n");
const encode = (s) => s.replace(/[\u21E5\u21E4]/g, "").replace(/\r?\n/g, "<br>");

// Notes in one line of text: [{start, end}], end exclusive (includes ⇤ if present).
function findNotes(text) {
  const out = [];
  let i = text.indexOf(OPEN);
  while (i >= 0) {
    const c = text.indexOf(CLOSE, i + 1);
    const end = c >= 0 ? c + 1 : text.length;
    out.push({ start: i, end });
    i = text.indexOf(OPEN, end);
  }
  return out;
}

// Where the note whose ⇥ is at `pos` ends (exclusive), or -1.
function noteEnd(doc, pos) {
  const line = doc.lineAt(pos);
  const rel = pos - line.from;
  if (line.text[rel] !== OPEN) return -1;
  const c = line.text.indexOf(CLOSE, rel + 1);
  return c >= 0 ? line.from + c + 1 : line.to;
}

function exitNote(view, wrap) {
  const pos = view.posAtDOM(wrap);
  const end = noteEnd(view.state.doc, pos);
  view.focus();
  if (end >= 0) view.dispatch({ selection: { anchor: end } });
}


// Put a real newline in a note box, whoever else is listening for Enter.
function insertNewline(e) {
  const ta = e.target;
  if (e._rnoteDone) return;
  e._rnoteDone = true;
  e.preventDefault();
  ta.setRangeText("\n", ta.selectionStart, ta.selectionEnd, "end");
  ta.dispatchEvent(new Event("input"));
}

class NoteWidget extends WidgetType {
  constructor(text) {
    super();
    this.text = text;
  }
  eq(other) {
    return other.text === this.text;
  }
  toDOM(view) {
    const wrap = document.createElement("span");
    wrap.className = "rnote-anchor";
    wrap.setAttribute("contenteditable", "false");
    const box = document.createElement("span");
    box.className = "rnote";
    const ta = document.createElement("textarea");
    ta.className = "rnote-input";
    ta.rows = 1;
    ta.placeholder = "note…";
    ta.value = decode(this.text);
    box.appendChild(ta);
    wrap.appendChild(box);

    const fit = () => {
      ta.style.height = "auto";
      ta.style.height = ta.scrollHeight + "px";
    };
    ta.addEventListener("input", () => {
      fit();
      const pos = view.posAtDOM(wrap);
      const end = noteEnd(view.state.doc, pos);
      if (end < 0) return;
      const hasClose = view.state.doc.sliceString(end - 1, end) === CLOSE;
      view.dispatch({
        changes: { from: pos + 1, to: hasClose ? end - 1 : end, insert: encode(ta.value) + (hasClose ? "" : CLOSE) },
        userEvent: "input.rnote",
      });
    });
    ta.addEventListener("keydown", (e) => {
      e.stopPropagation(); // keep Obsidian hotkeys off the main text
      const toggleKey = e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "m";
      if (e.key === "Enter" && !e.isComposing) {
        insertNewline(e);
      } else if (e.key === "Escape" || toggleKey) {
        e.preventDefault();
        exitNote(view, wrap);
      } else if (e.key === "Backspace" && ta.value === "") {
        // Backspace in an empty note deletes it
        e.preventDefault();
        const pos = view.posAtDOM(wrap);
        const end = noteEnd(view.state.doc, pos);
        view.focus();
        if (end >= 0) view.dispatch({ changes: { from: pos, to: end }, selection: { anchor: pos } });
      }
    });
    ta.addEventListener("blur", () => {
      if (ta.value === "") {
        // Drop notes left empty
        const pos = view.posAtDOM(wrap);
        const end = noteEnd(view.state.doc, pos);
        if (end >= 0) view.dispatch({ changes: { from: pos, to: end } });
      }
    });
    requestAnimationFrame(fit);
    return wrap;
  }
  updateDOM(dom) {
    const ta = dom.querySelector("textarea");
    const text = decode(this.text);
    if (ta && ta.value !== text && document.activeElement !== ta) {
      ta.value = text;
      ta.style.height = "auto";
      ta.style.height = ta.scrollHeight + "px";
    }
    return true;
  }
  ignoreEvent() {
    return true;
  }
}

function buildDecorations(view) {
  const decos = [];
  const doc = view.state.doc;
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = doc.lineAt(pos);
      const isTableRow = /^\s*\|/.test(line.text);
      for (const n of isTableRow ? [] : findNotes(line.text)) {
        const raw = line.text.slice(n.start + 1, line.text[n.end - 1] === CLOSE ? n.end - 1 : n.end);
        decos.push(Decoration.replace({ widget: new NoteWidget(raw) }).range(line.from + n.start, line.from + n.end));
      }
      pos = line.to + 1;
    }
  }
  return Decoration.set(decos, true);
}

const notesViewPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildDecorations(view);
    }
    update(u) {
      if (u.docChanged || u.viewportChanged) this.decorations = buildDecorations(u.view);
      if (u.docChanged || u.viewportChanged || u.geometryChanged) this.place(u.view);
    }
    place(view) {
      const outer = view.dom.parentElement && view.dom.parentElement.closest(".cm-editor");
      if (outer) return this.placeInCell(view, outer);
      this.placeMain(view);
    }
    // A table cell is its own little editor inside the page; its notes are
    // drawn fixed on screen, level with the cell, at the page's right edge.
    placeInCell(view, outer) {
      const scroller = outer.querySelector(".cm-scroller");
      view.requestMeasure({
        key: this,
        read: () => {
          const content = outer.querySelector(".cm-content");
          if (!content || !scroller) return [];
          const cr = content.getBoundingClientRect();
          const sr = scroller.getBoundingClientRect();
          const edge = Math.min(cr.right, sr.left + scroller.clientWidth) - 6;
          const items = [];
          for (const a of view.contentDOM.querySelectorAll(".rnote-anchor")) {
            if (a.closest(".cm-editor") !== view.dom) continue;
            const box = a.firstElementChild;
            const op = box && box.offsetParent;
            if (!op) continue;
            const or = op.getBoundingClientRect();
            // Anything between the cell and the page that clips its overflow
            // would hide the note, so those are opened up.
            const clip = [];
            for (let n = box.parentElement; n && n !== content; n = n.parentElement) {
              const cs = getComputedStyle(n);
              if (cs.overflowX !== "visible" || cs.overflowY !== "visible") clip.push(n);
            }
            items.push({ box, clip, left: edge - box.offsetWidth - or.left - op.clientLeft });
          }
          return items;
        },
        write: (items) => {
          for (const it of items) {
            it.clip.forEach((n) => n.classList.add("rnote-unclip"));
            it.box.style.right = "auto";
            it.box.style.left = Math.round(it.left) + "px";
          }
        },
      });
    }
    placeMain(view) {
      view.requestMeasure({
        key: this,
        read: () => {
          const cr = view.contentDOM.getBoundingClientRect();
          const sr = view.scrollDOM.getBoundingClientRect();
          const edge = Math.min(cr.right, sr.left + view.scrollDOM.clientWidth) - 6;
          const items = [];
          // Note boxes in this editor: editable ones, plus notes Obsidian has
          // drawn as plain text inside a table that is not being edited.
          const boxes = [];
          for (const a of view.contentDOM.querySelectorAll(".rnote-anchor")) {
            if (a.closest(".cm-editor") === view.dom) boxes.push(a.firstElementChild);
          }
          for (const sp of view.contentDOM.querySelectorAll("span.rnote")) {
            if (!sp.closest(".rnote-anchor") && sp.closest(".cm-editor") === view.dom) boxes.push(sp);
          }
          for (const box of boxes) {
            const op = box && box.offsetParent;
            if (!op) continue;
            const clip = [];
            for (let n = box.parentElement; n && n !== view.contentDOM; n = n.parentElement) {
              if (n.classList.contains("cm-line")) break;
              const cs = getComputedStyle(n);
              if (cs.overflowX !== "visible" || cs.overflowY !== "visible") clip.push(n);
            }
            const or = op.getBoundingClientRect();
            const shift = parseFloat(box.dataset.shift || "0");
            const r = box.getBoundingClientRect();
            items.push({ box, clip, left: edge - box.offsetWidth - or.left - op.clientLeft, top: r.top - shift, height: r.height });
          }
          return items;
        },
        write: (items) => {
          // Stack notes that would overlap: each starts below the one above.
          items.sort((a, b) => a.top - b.top);
          let bottom = -Infinity;
          for (const it of items) {
            it.clip.forEach((n) => n.classList.add("rnote-unclip"));
            const shift = Math.max(0, bottom + 6 - it.top);
            it.box.style.right = "auto";
            it.box.style.left = Math.round(it.left) + "px";
            it.box.style.transform = shift ? "translateY(" + Math.round(shift) + "px)" : "";
            it.box.dataset.shift = String(Math.round(shift));
            bottom = it.top + shift + it.height;
          }
        },
      });
    }
  },
  { decorations: (v) => v.decorations }
);

// The main cursor steps over a note as one unit.
const atomic = EditorView.atomicRanges.of((view) => {
  const p = view.plugin(notesViewPlugin);
  return p ? p.decorations : Decoration.none;
});

// Reserve the right column only in notes that have at least one side note.
const hasNotes = new WeakMap();
const contentClass = EditorView.contentAttributes.of((view) => {
  const doc = view.state.doc;
  if (!hasNotes.has(doc)) hasNotes.set(doc, doc.sliceString(0).includes(OPEN));
  if (!hasNotes.get(doc)) return null;
  const inCell = view.dom.closest(".cm-table-widget") || (view.dom.parentElement && view.dom.parentElement.closest(".cm-editor"));
  if (inCell) return null;
  return { class: "rnote-has", style: "padding-right: calc(var(--rnote-width) + var(--rnote-gap)) !important" };
});

class RightNotesSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl).setName("Column width (px)").addText((t) =>
      t.setValue(String(this.plugin.settings.width)).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (n > 40) {
          this.plugin.settings.width = n;
          await this.plugin.saveSettings();
        }
      })
    );
    new Setting(containerEl).setName("Gap between text and column (px)").addText((t) =>
      t.setValue(String(this.plugin.settings.gap)).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (n >= 0) {
          this.plugin.settings.gap = n;
          await this.plugin.saveSettings();
        }
      })
    );
  }
}

module.exports = class RightNotesPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.applyCss();

    this.registerEditorExtension([Prec.highest(notesViewPlugin), atomic, contentClass]);

    this.addCommand({
      id: "toggle-right-note",
      name: "Start a right-side note here",
      editorCallback: (editor) => this.newNote(editor),
    });

    this.addRibbonIcon("panel-right", "Right note here", () => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (view) this.newNote(view.editor);
    });

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor) => {
        menu.addItem((item) =>
          item.setTitle("Right note here").setIcon("panel-right").onClick(() => this.newNote(editor))
        );
      })
    );

    this.registerDomEvent(
      window,
      "keydown",
      (e) => {
        if (!(e.target instanceof HTMLTextAreaElement) || !e.target.classList.contains("rnote-input")) return;
        if (e.key === "Enter" && !e.isComposing) {
          insertNewline(e);
          e.stopImmediatePropagation();
        }
      },
      true
    );

    this.registerMarkdownPostProcessor((el) => this.processReading(el));
    this.addSettingTab(new RightNotesSettingTab(this.app, this));
  }

  onunload() {
    document.body.style.removeProperty("--rnote-width");
    document.body.style.removeProperty("--rnote-gap");
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.applyCss();
  }

  applyCss() {
    document.body.style.setProperty("--rnote-width", this.settings.width + "px");
    document.body.style.setProperty("--rnote-gap", this.settings.gap + "px");
  }

  // Insert an empty note at the cursor and put the typing focus in it.
  newNote(editor) {
    const focused = document.activeElement && document.activeElement.closest && document.activeElement.closest(".cm-editor");
    // Notes can't live inside a table, so a note started there goes just below it.
    const main = editor.cm;
    if (!main) return;
    const mainLine = main.state.doc.lineAt(main.state.selection.main.head);
    if ((focused && focused.closest(".cm-table-widget")) || /^\s*\|/.test(mainLine.text)) {
      const doc = main.state.doc;
      let n = mainLine.number;
      while (n < doc.lines && /^\s*\|/.test(doc.line(n + 1).text)) n++;
      const end = doc.line(n).to;
      const insertAt = end + 2; // after the blank line that ends the table
      main.focus();
      main.dispatch({ changes: { from: end, insert: "\n\n" + OPEN + CLOSE }, selection: { anchor: insertAt + 2 } });
      new Notice("Notes can't go inside a table, so this one is just below it.");
      this.focusNoteAt(main, insertAt);
      return;
    }
    const view = (focused && EditorView.findFromDOM(focused)) || main;
    const pos = view.state.selection.main.head;
    // If a note already sits level with this spot, carry on in that note.
    const at = view.coordsAtPos(pos);
    if (at) {
      for (const w of view.contentDOM.querySelectorAll(".rnote-anchor")) {
        const r = w.firstElementChild.getBoundingClientRect();
        if (at.top < r.bottom + 2 && at.bottom > r.top - 2) {
          const ta = w.querySelector("textarea");
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(ta.value.length, ta.value.length);
          if (ta.value !== "") {
            ta.setRangeText("\n", ta.value.length, ta.value.length, "end");
            ta.dispatchEvent(new Event("input"));
          }
          return;
        }
      }
    }
    view.dispatch({ changes: { from: pos, insert: OPEN + CLOSE }, selection: { anchor: pos + 2 } });
    this.focusNoteAt(view, pos);
  }

  focusNoteAt(view, pos) {
    const focusIt = (tries) => {
      for (const w of view.contentDOM.querySelectorAll(".rnote-anchor")) {
        if (w.closest(".cm-editor") === view.dom && view.posAtDOM(w) === pos) {
          w.querySelector("textarea").focus({ preventScroll: true });
          return;
        }
      }
      if (tries > 0) requestAnimationFrame(() => focusIt(tries - 1));
    };
    requestAnimationFrame(() => focusIt(5));
  }

  // Reading view: wrap ⇥...⇤ in a span that CSS moves into the column.
  processReading(el) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const hits = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue.includes(OPEN) && !node.parentElement.closest("code, pre, .rnote")) hits.push(node);
    }
    for (const t of hits) {
      // In a table, the note hangs off the whole section, level with its row.
      const cell = t.parentElement.closest("td, th");
      const block = cell ? el : t.parentElement.closest("p, li, h1, h2, h3, h4, h5, h6, blockquote, .callout-content");
      if (!block) continue;
      if (cell) {
        let n = cell;
        while (n && n !== el) {
          n.classList.add("rnote-static");
          n = n.parentElement;
        }
      }
      const rest = t.splitText(t.nodeValue.indexOf(OPEN));
      rest.nodeValue = rest.nodeValue.slice(1);
      const span = document.createElement("span");
      span.className = cell ? "rnote rnote-cell" : "rnote";
      rest.parentNode.insertBefore(span, rest);
      let cur = rest;
      while (cur) {
        if (cur.nodeType === Node.TEXT_NODE && cur.nodeValue.includes(CLOSE)) {
          const after = cur.splitText(cur.nodeValue.indexOf(CLOSE));
          after.nodeValue = after.nodeValue.slice(1);
          span.appendChild(cur);
          break;
        }
        const next = cur.nextSibling;
        span.appendChild(cur);
        cur = next;
      }
      block.classList.add("rnote-block");
    }
  }
};
