"use client";
import { useOrbit, useLoad } from "../state";
import { jstDate, jstMD, jstTime } from "@/domain/time";

const yen = (n: number) => (n === 0 ? "0" : n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString("ja-JP"));
const usd = (n: number | null) => (n === null ? "" : `（$${n.toFixed(4)}）`);
const ACTION = { schedule: "自動で予約", review: "確認待ちに回した", skip: "見送り" } as const;

/** 今日の様子：アカウントごとの自動運用の状態と、AI費用の実績 */
export function TodayPanel() {
  const { client, version, go, select, run } = useOrbit();
  const { data, error } = useLoad(() => client.api.todayOverview(), [client, version]);
  if (error) return <div className="notice bad" role="alert">{error}</div>;
  if (!data) return null;
  const c = data.cost;
  const when = (iso: string) => (jstDate(iso) === data.today ? `今日 ${jstTime(iso)}` : `${jstMD(iso)} ${jstTime(iso)}`);
  return (
    <article className="dash accounts" id="today" aria-labelledby="today-h" data-testid="today-panel">
      <div className="row">
        <h2 id="today-h">今日の様子</h2>
        <small>{jstMD(data.today + "T12:00:00+09:00")}</small>
      </div>
      <div className="metrics" role="group" aria-label="AI費用" data-testid="today-cost">
        <div className="metric">
          <label>AI費用（今日）</label>
          <b>{yen(c.today.yen)}円</b>
          <em>{c.today.count}回{usd(c.today.usd)}</em>
        </div>
        <div className="metric">
          <label>AI費用（今月）</label>
          <b>{yen(c.month.yen)}円</b>
          <em>{c.month.count}回{usd(c.month.usd)}</em>
        </div>
        <div className="metric">
          <label>月の予算</label>
          <b>{c.capYen > 0 ? `${c.capYen.toLocaleString("ja-JP")}円` : "未設定"}</b>
          <em>予算計上 {c.budgetUsedYen.toLocaleString("ja-JP")}円</em>
        </div>
      </div>
      <small className="muted">
        費用は応答のトークン数×単価で記録した実費です（円はドル換算の目安）。
        {c.month.estimatedCount > 0 && `うち${c.month.estimatedCount}回は実費記録の導入前、または単価不明のため設定単価での推計です。`}
        予算計上は1回ごとに1円単位へ切り上げています。
      </small>
      {data.globalStop && <p className="badge bad">全体停止中です</p>}
      <div className="stack mt" style={{ gap: 8 }}>
        {data.accounts.map((a) => (
          <div key={a.accountId} className="card" style={{ padding: "8px 10px" }} data-testid={`today-${a.accountId}`}>
            <div className="row">
              <button className="link" onClick={() => { select(a.accountId); go("accounts"); }}><b>{a.name}</b></button>
              <span className={`badge ${a.lv3 && !a.running ? "off" : ""}`}>
                ●　Lv.{a.level}{a.lv3 ? (a.running ? "　自動運用中" : "　自動運用は停止") : ""}
              </span>
            </div>
            <div className="chips" style={{ marginTop: 4 }}>
              <span className="chip">今日の公開 {a.publishedToday}件</span>
              <span className="chip">今日の予約 {a.scheduledToday}件{a.lv3 ? `／上限${a.dailyCap}件` : ""}</span>
              <span className="chip">次の予約 {a.nextAt ? when(a.nextAt) : "なし"}</span>
              {a.waiting > 0 && <span className="chip flag">自動運用の確認待ち {a.waiting}件</span>}
              {a.lv3 && <span className={`chip ${a.unusedSources === 0 ? "flag" : ""}`}>未使用の資料 {a.unusedSources}件</span>}
              <span className="chip">AI費用 今日{yen(a.costTodayYen)}円／今月{yen(a.costMonthYen)}円</span>
            </div>
            {a.blockers.length > 0 && <small className="off">動かすには：{a.blockers.join("／")}</small>}
            {a.adjust && (
              <div className="mt" style={{ marginTop: 6 }} data-testid={`adjust-${a.accountId}`}>
                <small style={{ display: "block" }}><b>Lv.4 配分の自動調整</b>：{a.adjust.status}</small>
                {a.adjust.stats.some((x) => x.posts > 0) && (
                  <small className="muted" style={{ display: "block" }}>
                    閲覧数の中央値（直近28日）：{a.adjust.stats.filter((x) => x.posts > 0).map((x) => `${x.theme} ${Math.round(x.medianViews ?? 0)}（${x.posts}件）`).join("／")}
                  </small>
                )}
                {a.adjust.last && (
                  <small className="muted" style={{ display: "block" }}>
                    前回：{when(a.adjust.last.at)} {a.adjust.last.reverted ? "（元に戻しました）" : a.adjust.last.applied ? "" : "（適用できませんでした）"} {a.adjust.last.reason}
                    {a.adjust.last.applied && !a.adjust.last.reverted && (
                      <button className="link" style={{ marginLeft: 6 }} onClick={() => run(() => client.api.revertRecommendation(a.adjust!.last!.id), "配分を元に戻しました")} data-testid={`adjust-revert-${a.accountId}`}>元に戻す</button>
                    )}
                  </small>
                )}
              </div>
            )}
            {a.lastAuto && (
              <small className="muted" style={{ display: "block" }}>
                最後の自動運用：{when(a.lastAuto.at)} {ACTION[a.lastAuto.action]}
                {a.lastAuto.slot ? `（${when(a.lastAuto.slot)}の枠）` : ""}
                {a.lastAuto.detail ? `　${a.lastAuto.action === "schedule" ? "テーマ：" : ""}${a.lastAuto.detail}` : ""}
              </small>
            )}
          </div>
        ))}
      </div>
    </article>
  );
}
