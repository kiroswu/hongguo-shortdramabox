/**
 * 只保留 Demo 需要的字段（与宿主 `api/types.ts` 对齐，删掉用不到的装饰字段）。
 * 皮肤与宿主是两个工程，**不要**跨目录 import——这里就是契约副本。
 */

export interface Episode {
  index: number;
  videoId: string;
  title: string;
  duration: number;
  cover: string;
  locked: boolean;
  /** 宿主 catalog 下发：本集点赞数 / 评论数 / 当前账号是否已赞。 */
  likeCount?: number;
  commentCount?: number;
  liked?: boolean;
  vertical?: boolean | null;
}

export interface Series {
  id: string;
  title: string;
  cover: string;
  intro: string;
  tags: string[];
  episodeCount: number;
  score: string;
  status: string;
  playCount: number;
  followCount: number;
  favorited: boolean;
  liked: boolean;
  episodes: Episode[];
  watchedEpisode: number;
  serializing: boolean;
  finished?: boolean;
  startVideoId: string;
  startEpisode: number;
  seasonIndex: number;
  multiSeason: boolean;
  vertical?: boolean | null;
  upcoming: boolean;
  reserved: boolean;
  subInfo: string;
  heat: string;
  kind: string;
  titleTag?: { text?: string } | null;
}

export interface FeedCategory {
  tabType: string;
  name: string;
}

export interface FeedItem {
  series: Series;
  episode: Episode | null;
  rankTag: unknown;
}

export interface FeedPage {
  items: FeedItem[];
  cursor: string;
  hasMore: boolean;
}

export interface SeriesPage {
  items: Series[];
  cursor: string;
  hasMore: boolean;
}

export interface SearchSuggestion {
  word: string;
  seriesId: string;
  cover: string;
  abstract: string;
}

export interface HistoryItem {
  series: Series;
  episodeIndex: number;
  videoId: string;
  positionSec: number;
  updatedAt: number;
}

export interface HistoryPage {
  items: HistoryItem[];
  cursor: string;
  hasMore: boolean;
}

export interface FilterOption {
  id: string;
  name: string;
}

export interface FilterGroup {
  key: string;
  name: string;
  options: FilterOption[];
}

export interface RankSub {
  id: string;
  name: string;
  desc: string;
}

export interface RankCategory {
  id: string;
  name: string;
  subs: RankSub[];
}

export interface RankItem {
  id: string;
  title: string;
  cover: string;
  intro: string;
  tags: string[];
  score: string;
  status: string;
  heat: string;
  badge: string;
  rankText: string;
}

export interface RankPage {
  items: RankItem[];
  cursor: string;
  hasMore: boolean;
  tabs?: RankCategory[];
}

export interface RankSelection {
  selected: string;
  sub: string;
  panel?: string;
  background?: string;
}

export interface Quality {
  name: string;
  width: number;
  height: number;
  url: string;
}

export interface PlayInfo {
  videoId: string;
  duration: number;
  qualities: Quality[];
  default: string;
  resumeSec: number;
}

/** 弹幕（宿主 Danmaku 返回，字段与官方前端对齐）。 */
export interface Danmaku {
  id: string;
  userId: string;
  text: string;
  timeMs: number;
  color: string;
  likeCount: number;
  liked: boolean;
}

/** 评论 / 回复（宿主 Comments / Replies 返回，字段与官方前端对齐）。 */
export interface Comment {
  id: string;
  userId: string;
  replyTo: string;
  userName: string;
  avatar: string;
  text: string;
  likeCount: number;
  liked: boolean;
  replyCount: number;
  createTime: number;
  score: number;
  scoreNote: string;
}

export interface CommentPage {
  items: Comment[];
  cursor: string;
  hasMore: boolean;
  total: number;
}

/** 剧评标签 / 剧评分页（宿主 Reviews 返回，继承评论分页字段）。 */
export interface ReviewTag {
  name: string;
  count: number;
}

export interface ReviewPage extends CommentPage {
  score: number;
  scoreCount: number;
  tags: ReviewTag[];
}

/** 相关推荐（宿主 Related 返回：同系列作品 + 猜你喜欢）。 */
export interface RelatedSeries {
  works: Series[];
  guess: Series[];
}

/** 分享链接结果（宿主 ShareLink 生成官方短链，失败回退长链）。 */
export interface ShareLinkResult {
  text: string;
  url: string;
  short?: boolean;
}

/** 上新日历（宿主 Calendar 返回，dates/today 由服务端下发，不在前端推算）。 */
export interface CalendarPage {
  items: Reservation[];
  cursor: string;
  hasMore: boolean;
  dates: string[];
  date: string;
  today: string;
}

/** 界面皮肤：宿主 SkinStatus / SkinInfo 的精简契约副本。 */
export interface SkinInfo {
  id: string;
  name: string;
  version: string;
  author: string;
  apiVersion: number;
  installedAt: number;
  manifest: boolean;
  active: boolean;
  /** 目录里仍有 index.html；false 表示文件被外部删过。 */
  intact: boolean;
}

export interface SkinStatus {
  apiVersion: number;
  activeId: string;
  skins: SkinInfo[];
  reverted: { id: string; at: number; reason: string } | null;
}

export interface Reservation {
  seriesId: string;
  title: string;
  cover: string;
  intro: string;
  online: boolean;
  subscribed: boolean;
  date?: string;
  heat?: string;
  score?: string;
  tags?: string[];
  kind?: string;
  expectedPublishTime?: number;
  hint?: string;
  note?: string;
}

export interface ReservationPage {
  items: Reservation[];
  cursor: string;
  hasMore: boolean;
  onlineTotal: number;
  offlineTotal: number;
}

export interface AppInfo {
  version: string;
  commit: string;
  platform: string;
}

export interface AppConfig {
  theme?: "dark" | "light";
  accent?: string;
  player?: Record<string, unknown>;
  [key: string]: unknown;
}
