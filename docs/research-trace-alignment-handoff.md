# jp-lit 調査ログの表示を共通化する実装指示書

2026-11-28。multilingual-research-mcpとjp-litの調査記録を、同じ見出しと判断基準で読めるようにする。jp-lit側の実装は、この指示書を受け取った作業セッションで進める。

## 到達点

保存済みセッションを人が読むMarkdownに書き出し、検索条件から元資料と採否の根拠、次の行動までたどれるようにする。見出しは既存Skillに合わせて「検索概要」「今回の確認範囲」「調査ログ」とする。

- **検索概要**　調査目的・対象範囲、利用経路、主な結果。
- **今回の確認範囲**　書誌・目次・要旨・本文などの確認範囲、候補の採否と理由、未確認事項、次の行動。
- **調査ログ**　保存された検索語と実際の条件、DB・経路、観察時刻、成否と件数、元レコードへのリンクまたは根拠参照。

## 実装の前提

1. `AGENTS.md`、`docs/reference.md` のセッショントレースとエクスポート、`docs/usage-guide.md` の調査方法、`skills/jp-lit-research/reference/03-evidence-and-output.md` を確認する。
2. `src/lib/persistence/exportSession.ts` の `full_log`、`src/lib/persistence/searchMethods.ts` の取得時情報、`sessionStore.ts` と `types.ts` のデータを再利用する。利用者が選べる別のMarkdown表示を、既存の `jp_lit_export_session` に追加する。引数名は現行の `profile` に合わせて実装計画で決め、従来の出力先との衝突を避ける。
3. `research_goal`、`scope_note`、`source_plans`、`open_questions`、`next_actions`、検索ごとの `search_attempt`、`decisions`、`evidence_scope` と参照を表示する。API・公式画面・外部Web・手動観察の出所と、保存時刻と観察時刻を区別する。
4. 提供元の総件数、実際の取得件数、選別した件数は記録の意味どおりに表示する。正常0件、部分成功、失敗・停止、未実行、未記録を区別する。失敗で検索entryが保存されなかった場合は、保存済みの未確認事項・次の行動を表示する。件数不明は0件にせず、調査方法の最新entryを全実行履歴として扱わない。
5. 既存 `full_log`・`selected`・`unselected`・`methods`、JSON・CSL JSON、保存データの互換性を検証する。再出力、旧セッション、正常0件、部分成功、検索entryがない失敗、本文未確認の候補を含むテストを追加し、関連テストとrepo指定の検証を実行する。前回の記録や別repoの保存データは引き続き各repoの形式で扱う。

multilingual側の表示仕様は `J:/apps/multilingual-research-mcp/.worktrees/jp-lit-research-log-20261128/docs/reviews/2026-11-28-jp-lit-research-trace-contract.md`。実装ブランチは `codex/jp-lit-research-log` で、呼び出しは `research_export_session(mode="research_log", format="markdown")`。jp-lit側の実装・テスト・利用ガイド・引き継ぎをこのrepo内で完結させ、配布と公開は別工程とする。

## jp-lit 側の引き継ぎ

ローカルブランチ `codex/jp-lit-research-log` の呼び出しは `jp_lit_export_session(session_id=SID, profile="research_log", format="markdown")`。出力は `exports/<session_id>.research_log.md` に保存する。既存ファイルを更新する場合は `overwrite=true` を指定する。

- [実装計画と対応状況](../plans/research_log_export_plan.md)
- [使い方ガイド](usage-guide.md#調査ログをmarkdownで書き出す)
- [ツール仕様](reference.md#jp_lit_export_session)
- [表示処理](../src/lib/persistence/researchLog.ts)と[回帰テスト](../tests/jpLitResearchLog.test.ts)

独立レビューを受け、予定にあるだけの経路は「実行結果未記録」、保留・見送りが記録された経路は利用履歴を踏まえて「未実行」と表示する。公式画面で保存された閲覧状態と、提供元の総件数・取得件数・応答収録件数・注釈の抽出件数をそれぞれの根拠に沿って表示する。検索語と送信条件は元の空白を保持する。旧セッションでは現時点のキャッシュを参照したことを表示し、観察日時の欠落を保存日時で補わない。

配布・公開は別工程。配布時は導入先の jp-lit と同梱 Skill が、このプロファイルを使える版へ揃っていることを確認する。
