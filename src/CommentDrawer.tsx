/**
 * 评论抽屉：评论列表 + 二级回复展开 + 点赞 + 发评论。
 * 数据走宿主 Comments / Replies / LikeComment / SendComment；接口失败安静降级为空列表。
 */
import { useEffect, useRef, useState } from "react";
import { api } from "./bridge";
import { EmojiText, EMOJI_TOKENS, emojiSrc } from "./emoji";
import { RichInput } from "./RichInput";
import type { RichInputHandle } from "./RichInput";
import { toast } from "./toast";
import type { Comment } from "./types";
import { ErrorNote, Icon, Spinner, timeText } from "./ui";

interface ReplyState {
  items: Comment[];
  cursor: string;
  hasMore: boolean;
  open: boolean;
  loading: boolean;
}

const EMPTY_REPLY: ReplyState = { items: [], cursor: "", hasMore: false, open: false, loading: false };

export function CommentDrawer(props: {
  seriesId: string;
  videoId: string;
  onClose: () => void;
  onCommentAdded?: () => void;
}) {
  const { seriesId, videoId } = props;
  const [items, setItems] = useState<Comment[]>([]);
  const [cursor, setCursor] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyMore, setBusyMore] = useState(false);
  const [error, setError] = useState("");
  const [replies, setReplies] = useState<Record<string, ReplyState>>({});
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<RichInputHandle | null>(null);

  const load = async (reset: boolean) => {
    if (reset) { setLoading(true); setError(""); } else setBusyMore(true);
    try {
      const page = await api.comments(seriesId, videoId, reset ? "" : cursor);
      setItems((prev) => (reset ? page.items : [...prev, ...page.items]));
      setCursor(page.cursor);
      setHasMore(page.hasMore);
      setTotal(page.total || 0);
    } catch (cause) {
      if (reset) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
      setBusyMore(false);
    }
  };

  useEffect(() => { void load(true); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [seriesId, videoId]);

  /** Esc 关闭抽屉；点击抽屉外（遮罩）也关闭。 */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); props.onClose(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [props.onClose]);

  const toggleReplies = async (comment: Comment) => {
    const current = replies[comment.id] ?? EMPTY_REPLY;
    if (current.open) {
      setReplies((prev) => ({ ...prev, [comment.id]: { ...current, open: false } }));
      return;
    }
    setReplies((prev) => ({ ...prev, [comment.id]: { ...current, open: true, loading: true } }));
    try {
      const page = await api.replies(seriesId, videoId, comment.id, "");
      setReplies((prev) => ({
        ...prev,
        [comment.id]: { ...(prev[comment.id] ?? current), items: page.items, cursor: page.cursor, hasMore: page.hasMore, open: true, loading: false },
      }));
    } catch {
      setReplies((prev) => ({ ...prev, [comment.id]: { ...(prev[comment.id] ?? current), open: true, loading: false } }));
    }
  };

  const loadMoreReplies = async (comment: Comment) => {
    const current = replies[comment.id] ?? EMPTY_REPLY;
    if (!current.hasMore || current.loading) return;
    setReplies((prev) => ({ ...prev, [comment.id]: { ...current, loading: true } }));
    try {
      const page = await api.replies(seriesId, videoId, comment.id, current.cursor);
      setReplies((prev) => ({
        ...prev,
        [comment.id]: {
          ...(prev[comment.id] ?? current),
          items: [...(prev[comment.id]?.items ?? []), ...page.items],
          cursor: page.cursor, hasMore: page.hasMore, loading: false,
        },
      }));
    } catch {
      setReplies((prev) => ({ ...prev, [comment.id]: { ...(prev[comment.id] ?? current), loading: false } }));
    }
  };

  const toggleLike = (comment: Comment, isReply = false, parentId = "") => {
    const next = !comment.liked;
    const patch = (item: Comment) => item.id === comment.id
      ? { ...item, liked: next, likeCount: Math.max(0, item.likeCount + (next ? 1 : -1)) }
      : item;
    if (isReply) {
      setReplies((prev) => {
        const state = prev[parentId] ?? EMPTY_REPLY;
        return { ...prev, [parentId]: { ...state, items: state.items.map(patch) } };
      });
    } else {
      setItems((prev) => prev.map(patch));
    }
    void api.likeComment(comment.id, next).catch(() => {
      if (isReply) {
        setReplies((prev) => {
          const state = prev[parentId] ?? EMPTY_REPLY;
          return { ...prev, [parentId]: { ...state, items: state.items.map((item) => item.id === comment.id ? comment : item) } };
        });
      } else {
        setItems((prev) => prev.map((item) => item.id === comment.id ? comment : item));
      }
      toast("点赞失败");
    });
  };

  const submit = async () => {
    const text = (inputRef.current?.value() ?? draft).trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const created = await api.sendComment(seriesId, videoId, text);
      setItems((prev) => [created, ...prev]);
      inputRef.current?.clear();
      setDraft("");
      setEmojiOpen(false);
      setTotal((value) => value + 1);
      props.onCommentAdded?.();
      toast("评论已发布");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      toast(message.includes("@login:") ? "请先登录后再评论" : "评论发送失败");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="cmt-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) props.onClose(); }}>
      <aside className="cmt-drawer" ref={drawerRef} onMouseDown={(event) => event.stopPropagation()}>
        <header className="cmt-head">
          <b>评论</b>
          <span>{total ? `${total} 条` : "一起聊聊"}</span>
          <button className="player-icon" type="button" title="关闭评论" onClick={props.onClose}><Icon name="close" size={14} /></button>
        </header>
        <div className="cmt-rule" />

        <div className="cmt-scroll">
          {loading ? <Spinner label="正在读取评论" /> : null}
          {error ? <ErrorNote message={error} onRetry={() => void load(true)} /> : null}
          {!loading && !error && !items.length ? (
            <div className="cmt-empty">还没有评论，来抢第一楼。</div>
          ) : null}
          <ul className="cmt-list">
            {items.map((comment) => {
              const reply = replies[comment.id] ?? EMPTY_REPLY;
              return (
                <li className="cmt-item" key={comment.id}>
                  <div className="cmt-avatar">
                    {comment.avatar ? <img src={comment.avatar} alt="" /> : <Icon name="user" size={16} />}
                  </div>
                  <div className="cmt-body">
                    <div className="cmt-name">{comment.userName || "观众"}<i>{timeText(comment.createTime)}</i></div>
                    <p className="cmt-text"><EmojiText text={comment.text} /></p>
                    <div className="cmt-actions">
                      <button
                        className={comment.liked ? "on" : ""}
                        type="button"
                        onClick={() => toggleLike(comment)}
                        title={comment.liked ? "取消点赞" : "点赞"}
                      >
                        <Icon name="thumb" size={13} /> {comment.likeCount || "赞"}
                      </button>
                      <button className={reply.open ? "on" : ""} type="button" onClick={() => void toggleReplies(comment)}>
                        <Icon name="comment" size={13} /> {comment.replyCount ? `${comment.replyCount} 条回复` : "回复"}
                        <Icon name="chevron" size={10} />
                      </button>
                    </div>
                    {reply.open ? (
                      <div className="cmt-replies">
                        {reply.loading && !reply.items.length ? <span className="cmt-hint">读取回复中…</span> : null}
                        {reply.items.map((child) => (
                          <div className="cmt-reply" key={child.id}>
                            <div className="cmt-reply-avatar">
                              {child.avatar ? <img src={child.avatar} alt="" /> : <Icon name="user" size={12} />}
                            </div>
                            <div className="cmt-reply-body">
                              <div className="cmt-name">{child.userName || "观众"}<i>{timeText(child.createTime)}</i></div>
                              <p className="cmt-text">
                                {child.replyTo ? <em>回复 @{child.replyTo}：</em> : null}<EmojiText text={child.text} size={14} />
                              </p>
                              <button
                                className={`cmt-reply-like${child.liked ? " on" : ""}`}
                                type="button"
                                onClick={() => toggleLike(child, true, comment.id)}
                              >
                                <Icon name="thumb" size={11} /> {child.likeCount || "赞"}
                              </button>
                            </div>
                          </div>
                        ))}
                        {reply.hasMore ? (
                          <button className="cmt-more" type="button" disabled={reply.loading} onClick={() => void loadMoreReplies(comment)}>
                            {reply.loading ? "加载中…" : "查看更多回复 →"}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          {hasMore ? (
            <div className="cmt-more-wrap">
              <button className="btn" type="button" disabled={busyMore} onClick={() => void load(false)}>
                {busyMore ? "加载中…" : "加载更多评论"}
              </button>
            </div>
          ) : null}
        </div>

        <div className="cmt-compose">
          {emojiOpen ? (
            <div className="cmt-emoji-picker">
              {EMOJI_TOKENS.map((token) => (
                <button key={token} type="button" title={token} onClick={() => inputRef.current?.insertEmoji(token)}>
                  <img src={emojiSrc(token)} alt={token} draggable={false} />
                </button>
              ))}
            </div>
          ) : null}
          <button
            className="cmt-emoji-btn"
            type="button"
            title="选择表情"
            onClick={() => setEmojiOpen((value) => !value)}
          >☺</button>
          <RichInput
            ref={inputRef}
            className="cmt-rich-input"
            placeholder="说点什么… Enter 发送"
            onChange={setDraft}
            onEnter={() => void submit()}
            onEscape={() => setEmojiOpen(false)}
          />
          <button className="btn" type="button" disabled={!draft.trim() || sending} onClick={() => void submit()}>
            {sending ? "发送中" : "发送"}
          </button>
        </div>
      </aside>
    </div>
  );
}
