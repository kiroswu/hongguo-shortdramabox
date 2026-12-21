/**
 * 表情渲染：上游文本用 `[名字]` 代码携带表情（官方 hgplayer 同款，1~8 个非空白字符）。
 * 53 张 webp 放在 `public/emoji/`，随皮肤包一起发布；未知代码原样保留为文本。
 * 相对路径 `emoji/` 配合 Vite `base:"./"`，在 skin://、file:// 与蜂巢部署下都能取到。
 */
import type { ReactNode } from "react";

const FILES: Record<string, string> = {
  "[微笑]": "e01", "[偷笑]": "e02", "[笑]": "e03", "[什么]": "e04", "[害羞]": "e05",
  "[爱慕]": "e06", "[飞吻]": "e07", "[奸笑]": "e08", "[尬笑]": "e09", "[思考]": "e10",
  "[撇嘴]": "e11", "[做鬼脸]": "e12", "[酷]": "e13", "[翻白眼]": "e14", "[惊呆]": "e15",
  "[震惊]": "e16", "[送心]": "e17", "[委屈]": "e18", "[快哭了]": "e19", "[笑哭]": "e20",
  "[哭]": "e21", "[大笑]": "e22", "[舔屏]": "e23", "[怒]": "e24", "[捂脸]": "e25",
  "[吐]": "e26", "[恐惧]": "e27", "[抓狂]": "e28", "[敬礼]": "e29", "[石化]": "e30",
  "[OK]": "e31", "[赞]": "e32", "[爱心]": "e33", "[伤心]": "e34", "[KISS]": "e35",
  "[懂了]": "e36", "[探究]": "e37", "[重拳出击]": "e38", "[吃瓜]": "e39", "[盯]": "e40",
  "[你细品]": "e41", "[赶稿中]": "e42", "[注意]": "e43", "[饱了]": "e44", "[码住]": "e45",
  "[学会了]": "e46", "[顶帖]": "e47", "[求爆更]": "e48", "[求关注]": "e49", "[爽]": "e50",
  "[鼓掌]": "e51", "[没看够]": "e52", "[送花]": "e53",
};

/** 表情选择器用的全部代码（顺序与官方 webp 编号一致）。 */
export const EMOJI_TOKENS = Object.keys(FILES);

const TOKEN = /(\[[^\s[\]]{1,8}\])/g;
const EMOJI_BASE = "emoji/";

export function emojiSrc(token: string): string {
  const file = FILES[token];
  return file ? `${EMOJI_BASE}${file}.webp` : "";
}

/** 把 `[微笑]` 之类的代码切成文本片段与 <img>，其余字符原样输出。 */
export function EmojiText(props: { text: string; size?: number; className?: string }): ReactNode {
  const { text, size = 16, className } = props;
  if (!text) return null;
  const parts = text.split(TOKEN);
  return (
    <span className={className}>
      {parts.map((part, index) => {
        const file = FILES[part];
        if (!file) return part;
        return (
          <img
            key={`${part}-${index}`}
            className="inline-emoji"
            src={`${EMOJI_BASE}${file}.webp`}
            alt={part}
            title={part}
            width={size}
            height={size}
            draggable={false}
          />
        );
      })}
    </span>
  );
}
