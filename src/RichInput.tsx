/**
 * 行内表情输入：contenteditable 里把 `[名字]` 显示成图片，发出时再序列化回代码。
 *
 * 原生 input 无法内嵌图片，而「选表情后输入框里就该看到表情」是刚需。
 * 用内容可编辑 div + data-emoji 标记的 <img>，序列化时把 img 还原成 `[名字]`。
 * 保持 React 非受控（只在挂载/外部清空时写 DOM），避免每次按键重设 innerHTML 丢光标。
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { emojiSrc } from "./emoji";

export interface RichInputHandle {
  /** 当前文本（表情为 `[名字]` 代码）。 */
  value: () => string;
  /** 清空输入。 */
  clear: () => void;
  /** 在光标处插入一个表情。 */
  insertEmoji: (token: string) => void;
  focus: () => void;
}

export const RichInput = forwardRef<RichInputHandle, {
  placeholder?: string;
  maxLength?: number;
  className?: string;
  onEnter?: () => void;
  onEscape?: () => void;
  onChange?: (text: string) => void;
}>(function RichInput(props, ref) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  const serialize = (): string => {
    const host = hostRef.current;
    if (!host) return "";
    const walk = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
      if (node.nodeType !== Node.ELEMENT_NODE) return "";
      const el = node as HTMLElement;
      if (el.tagName === "IMG") return el.dataset.emoji ?? "";
      if (el.tagName === "BR") return "\n";
      return Array.from(el.childNodes).map(walk).join("");
    };
    return Array.from(host.childNodes).map(walk).join("");
  };

  useImperativeHandle(ref, () => ({
    value: serialize,
    clear: () => {
      if (hostRef.current) hostRef.current.innerHTML = "";
      props.onChange?.("");
    },
    insertEmoji: (token: string) => {
      const host = hostRef.current;
      if (!host) return;
      host.focus();
      const img = document.createElement("img");
      img.className = "inline-emoji";
      img.src = emojiSrc(token);
      img.alt = token;
      img.dataset.emoji = token;
      img.width = 17;
      img.height = 17;
      img.draggable = false;
      const selection = window.getSelection();
      const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      if (range && host.contains(range.commonAncestorContainer)) {
        range.deleteContents();
        range.insertNode(img);
        range.setStartAfter(img);
        range.collapse(true);
        selection?.removeAllRanges();
        selection?.addRange(range);
      } else {
        host.appendChild(img);
      }
      props.onChange?.(serialize());
    },
    focus: () => hostRef.current?.focus(),
  }));

  useEffect(() => {
    // 挂载时按初始占位渲染为空；清空由 clear() 负责，不在此处反复写 DOM。
  }, []);

  return (
    <div
      ref={hostRef}
      className={`rich-input${props.className ? ` ${props.className}` : ""}`}
      contentEditable
      role="textbox"
      aria-multiline={false}
      suppressContentEditableWarning
      data-placeholder={props.placeholder}
      onInput={() => props.onChange?.(serialize())}
      onPaste={(event) => {
        // 纯文本粘贴，避免外部富文本样式污染。
        event.preventDefault();
        const text = event.clipboardData.getData("text/plain");
        document.execCommand("insertText", false, text);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          props.onEnter?.();
        }
        if (event.key === "Escape") props.onEscape?.();
      }}
    />
  );
});
