# jp-lit MCP + Skill 使い方ガイド

このガイドでは、MCP と Skill のインストールを済ませた後に「実際どう使うか」を説明します。インストール手順は別ドキュメントに譲り、ここでは調査依頼の出し方・結果の読み方・MCP 単体と Skill 併用の使い分けを中心に紹介します。

インストール手順は次を参照してください。通常導入では、各ガイドの `npx` ベースの手順を使います。

- [Codex App](install/codex-app.md)
- [Codex CLI](install/codex-cli.md)
- [Cursor](install/cursor.md)
- [Claude Code](install/claude-code.md)
- [GitHub CLI で Skills を入れる](install/github-skills.md)
- [TEIの使い方](tei-reader.md): 万葉集・延喜式でTEIを使う実研究と論文、廣瀬本での読解と文献調査の往復、公開資料とjp-litでの探し方、保存XMLの読解手順
- [IIIF比較・画像読解](iiif-workbench.md): 複数機関の公開画像を並べ、選択ページ・矩形と原テキストを出典付きでAIへ渡す手順。v0.22.0の任意CLIを使います。
- [書籍構造の共通基盤](book-structure.md): 位置付きOCRから辞書項目・図版・説明文の候補を保存し、SQLite・TEIから原画像へ戻る手順。図群・部分図の対応と20ページの検証結果もまとめています。

呼び出し例の `SID` は、調査開始時に `jp_lit_start_session` が返す `session_id` です。検索・取得・照合・注釈・exportには同じIDを毎回指定します。通常はAIが調査IDを管理します。以下のtool呼び出しは引数を示す擬似コードなので、直接呼ぶ場合は `SID` を実際のIDに置き換えてください。

```text
SID = jp_lit_start_session(research_goal="調査テーマ").session_id
```

導入後に環境だけ切り分けたい場合は、次の軽量診断を使えます。

```bash
npx -y jp-lit-mcp doctor
```

`doctor` は `Node.js 22` 以上、パッケージバージョン、同梱 Skills、cache / exports の書き込み、環境変数 `CINII_RESEARCH_APP_ID` の有無を確認します。`CINII_RESEARCH_APP_ID` は CiNii Research の API 利用登録で取得する `appid` を入れるための名前です。未設定時は、CiNii 検索が警告付きで続行されることと、KAKEN API tool が実行できないことを分けて表示します。検索品質や外部 DB の応答を測る live API チェックではありません。

## 目次

- [基本の考え方](#基本の考え方)
  - [確認・本文・優先度・根拠の読み方](#確認本文優先度根拠の読み方)
  - [文献DBモードでは 1 回の返答で複数検索することがある](#文献dbモードでは-1-回の返答で複数検索することがある)
  - [調査後に残るもの](#調査後に残るもの)
  - [サブエージェント利用について](#サブエージェント利用について)
- [文献検証モード](#文献検証モード)
- [まず何を頼めばよいか](#まず何を頼めばよいか)
  - [文献を探したい](#文献を探したい)
  - [別名義や件名を確認したい](#別名義や件名を確認したい)
  - [研究課題・報告書 PDF を探したい](#研究課題報告書-pdf-を探したい)
  - [候補を外部書誌 DB で照合したい](#候補を外部書誌-db-で照合したい)
  - [書誌や所蔵を確認したい](#書誌や所蔵を確認したい)
  - [デジコレ全文から特定の語を探したい](#デジコレ全文から特定の語を探したい)
  - [古い表記や表記ゆれで探したい](#古い表記や表記ゆれで探したい)
  - [図版・挿絵を探したい](#図版挿絵を探したい)
  - [会議録を探したい](#会議録を探したい)
  - [検索結果を整理し直す](#検索結果を整理し直す)
  - [調査セッションの保存・エクスポート](#調査セッションの保存エクスポート)
- [MCP 単体で使う場合](#mcp-単体で使う場合)
- [主な DB / source の概要](#主な-db--source-の概要)
  - [参考書誌・索引・有料DBでの追加確認](#参考書誌索引有料dbでの追加確認)
  - [地方公共図書館・地域資料の追加確認](#地方公共図書館地域資料の追加確認)
- [結果の読み方](#結果の読み方)
- [候補確度と本文確認の読み方](#候補確度と本文確認の読み方)
- [調査がうまくいかない時](#調査がうまくいかない時)
- [調査行動へのフィードバック](#調査行動へのフィードバック)
- [目的別のよくある使い分け](#目的別のよくある使い分け)

---

## 基本の考え方

`jp-lit-mcp` は、日本語の文献・資料を検索・取得するための MCP サーバーです。書誌情報・本文 OCR・ページ画像 URL・図版情報など、文献調査に必要な情報を幅広く返します。

Skill（`jp-lit-research` スキル）を組み合わせると、エージェントが依頼内容を読み取り、適切な source を選択し、検索語を展開し、結果の確からしさを段階的に整理してくれます。貼り付け文章に含まれる文献の実在性を確認したい場合は、別の `jp-lit-verification` スキルを使います。

| 役割                                 | 担当                        |
| ------------------------------------ | --------------------------- |
| 検索・取得                           | MCP（`jp_lit_search` など） |
| 調査手順の判断・検索語展開・結果整理 | Skill                       |

Skill なしでも MCP 単体で使えますが、その場合は source やツール名をある程度明示する使い方をおすすめします。調査の安定性を高めたい場合は Skill の併用が向いています。

検索語の展開では、必要に応じて NDL Authorities も参照し、別名義や件名標目を手がかりにします。

Skill を確実に起動したい場合は、依頼の先頭に `文献DBで` または `文献DBを始めます` を付けてください。一度起動したらそのセッション中は継続し、毎回検索前に調査計画を提示して確認を取ります。

```text
文献DBで、近代日本の労働文化について、論文と図書を探してください。
```

```text
文献DBを始めます。明治期の俳句雑誌について、最初に見るべき資料と、使うべき DB を教えてください。
```

文献DBモードでは、未知の文献・資料・調べ方を探索する調査の場合、検索前に原則として次を参照して調査計画を作ります。タイトル・著者・ISBN・NCID・DOI などが明確な単純所蔵確認・書誌確認だけは省略できますが、0 件・ノイズ過多・初出/掲載号/一般誌記事探索に分岐したらここへ戻ります。

- レファ協の調べ方マニュアル
- レファ協の類似事例
- NDL リサーチ・ナビの該当分野ページ

ここで得た検索語候補、参考資料、DB 候補、調査順序をもとに「まずどの source をどう使うか」を決め、計画をユーザーに提示して確認を取ってから検索へ進みます。これらは答えをそのまま返すためではなく、調査ルートを組み立てるために使います。

### 確認・本文・優先度・根拠の読み方

`jp-lit-mcp` は、LLM が文献の内容把握や学術的位置づけを最終決定するためのものではありません。エージェントは、本文を読んでいない文献でも、タイトル・要旨・目次・書評・出版社紹介・Web 上の断片から仮整理することがあります。その場合は、本文読解ではないことと、何を根拠にした整理かを示します。

検索結果の `availability.online=true` は、オンライン上にレコード、リンク、PDF、HTML、デジコレ、リポジトリページ等の入口があることを示します。これは、エージェントが本文や該当箇所を読んだことを意味しません。本文を読んだ場合だけ `確認: 本文` / `本文: 確認済み` と表示します。

| 表示 | 意味 |
| --- | --- |
| `仮整理` | 候補を探索上どう見ているか。本文未読でも、根拠を明示して使う |
| `優先` | 調査上の確認優先度。文献価値の確定ではない |
| `根拠` | 仮整理や優先度の材料。本文、要旨、目次、書評、出版社紹介など |
| `確認` | エージェントがどこまで確認したか |
| `本文` | 本文への入口・アクセス可否・読了状態 |
| `次` | 次に人間またはエージェントが確認すべきこと |

`確認` には、たとえば `確認: 書誌`、`確認: 要旨`、`確認: 目次`、`確認: 本文`、`確認: 引用経由` があります。`本文` には、`本文: 未確認`、`本文: オンライン入口あり未読`、`本文: オンライン入口なし`、`本文: アクセス制限`、`本文: 確認済み` があります。

短い出力例:

```text
仮整理: 笠原説への批判候補
優先: 保留
根拠: タイトル・NDL書誌
確認: 書誌 / 本文: オンライン入口なし / 次: 所蔵確認
```

```text
仮整理: 合作説寄りの論点整理候補
優先: 中
根拠: CiNii/IRDB要旨
確認: 要旨 / 本文: オンライン入口あり未読 / 次: PDFを開く
```

```text
仮整理: 近代都市文化研究の背景文献候補
優先: 中
根拠: 目次・出版社紹介
確認: 目次 / 本文: オンライン入口なし / 次: 所蔵確認
```

`優先` は読む順番や確認順を決めるための作業上の目安です。候補はフラットに並べるだけでなく、資料種別、出版社・媒体、シリーズ、著者属性、引用・書評状況、刊行時期、本文確認状況などを見て、`優先: 高` / `中` / `低` / `保留` のように仮に整理することがあります。ただし、出版社や媒体だけで文献の価値を確定しません。

候補に DOI、タイトル、著者、刊行年がある場合は、`jp_lit_enrich_record` で Crossref / OpenAlex による外部書誌照合を行えます。これは候補が実在するか、DOI が一致するか、同名候補と混ざっていないかを見る補助です。照合ヒットや引用数は読む順番の材料にはできますが、本文到達性・本文読了・研究上の重要度を保証しません。日本語人文系では Crossref / OpenAlex に未収録でも重要な論文・図書・紀要・地域資料が普通にあります。

自費出版、個人出版支援、オンデマンド出版は、編集・査読・流通経路や典拠の確認が難しいことがあるため、主題に一致するだけで `優先: 高` にはせず、著者属性、典拠の扱い、引用状況、専門的な書評・批判・応答、本文確認状況を見て、`中` または `保留` から評価します。

二次情報も、何についての根拠かを分けて扱います。本文は内容把握の根拠、学会誌・研究会誌・紀要・専門誌の署名書評、批判、応答、紹介論文は受容や評価を見る根拠、DB 件名は主題推定の根拠、出版社紹介は内容紹介の根拠です。学術的な書評や応答は単なる周辺情報として落とさず、主要文献の位置づけを確認する材料として候補に残します。出版社紹介や検索スニペットを、本文読解や学術的評価の代わりにはしません。

文献DBモードでは、Web は主経路ではなく補助確認です。出版社・団体の性格、著者属性、本文や公式 PDF の所在、DB で示唆された専門的書評・批判・応答の追跡などに使い、`根拠: Web補助確認` のように DB 書誌・要旨・目次・本文確認とは分けて記録します。ユーザーが明示した場合を除き、Web検索だけで候補集合を作ったり、一般的な検索結果や紹介文を学術的評価の根拠にしたりしません。

刊行直後の反応、論争、イベント、未発表資料への言及は、Yahoo!リアルタイム検索などの速報Web検索が調査の発端になることがあります。これは既存のWeb補助確認の一部です。投稿URL、投稿日時、投稿者、検索語、確認日時、リンク先を `evidence_type: agent_web` / `stability: ephemeral` として同じ調査 `session_id` の `next_actions[].evidence_refs[]` または `open_questions[].evidence_refs[]` に残します。投稿自体を典拠にはせず、出版社、雑誌、NDL、CiNii等で正式に確認します。

たとえば、Yahoo!リアルタイム検索で研究者の投稿から書評と雑誌掲載情報を見つけた場合、投稿は「書評と掲載情報へ進んだ発見経路」として保存します。その後、書評本文や掲載誌の公式ページ、NDL・CiNiiの書誌を別々に確認し、最終回答でも `速報Webで発見` と `正式 sourceで確認` を分けます。正式確認できなかった情報は候補または未確認事項に留めます。

```json
{
  "action": "リンク先の書評と掲載情報を正式 source で確認する",
  "reason": "速報Web投稿は調査の発端であり確証ではないため",
  "priority": "high",
  "evidence_refs": [
    {
      "evidence_type": "agent_web",
      "stability": "ephemeral",
      "discovery_source": "Yahoo!リアルタイム検索",
      "query": "河野有理 McMullen Nakai",
      "url": "https://search.yahoo.co.jp/realtime/example-post",
      "author": "河野有理",
      "published_at": "2026-08-10T09:00:00+09:00",
      "checked_at": "2026-08-10T10:00:00+09:00",
      "linked_urls": ["https://example.org/review"],
      "quote_or_summary": "書評と掲載誌情報へ進む発見経路"
    }
  ]
}
```

個人 Web、ブログ、note などを補助確認として使う場合は、最低限、プロフィール、所属・肩書、専門分野、researchmap / KAKEN / CiNii / ORCID / 大学ページ等へのリンク、記事内の出典やページ番号を確認します。プロフィール未確認なら、探索上の手がかりに留め、`次: 発信者プロフィール確認` のように残します。

Amazon レビュー、読書メーター、匿名レビュー、SNS 短文、検索スニペットは、原則として探索ヒントです。学術的評価・内容把握・立場分類の根拠にはしません。使う場合は `根拠: 読者レビュー` のように明示します。

### 文献DBモードでは 1 回の返答で複数検索することがある

`文献DB` モードの返答は、必ずしも 1 回の `jp_lit_search` の結果そのものではありません。実際には、同じ返答の裏で query や source を変えながら複数回検索し、その要点をまとめて返すことがあります。

たとえば、

- `ndl_search` で広く存在確認
- `cinii_articles` で論文に絞り込み
- `ndl_catalog` で図書・所蔵を確認

のように段階的に進めます。

このとき `jp_lit_search` の `total` / `limit` / `page` は **各検索呼び出し単位** の値です。Skill 併用時は、可能な限り次を返答に含めます。

- 今回の返答が何回の検索を束ねたものか
- 各検索で何を確かめるために query / source を変えたか
- 各検索で全何件中何件取得したか
- 最終候補にどの検索結果を使ったか

文献DBモードの回答では、末尾に `検索概要`、`今回の確認範囲`、`調査ログ` が付くことがあります。`調査ログ` の `total` は検索元が返した総ヒット数、`取得件数` は実際に取得した件数、`抽出件数` は回答に使う候補として選別した件数です。取得件数と抽出件数が違う場合は、全件を読んだわけではなく、確認範囲を区切って候補を出していると読んでください。

### 調査後に残るもの

文献DBモードでは、調査後の情報を次の層に分けて扱います。

| 層 | 用途 | 主な読者 |
| --- | --- | --- |
| `cache` | 検索結果・取得 payload の保管。再整理や再検証の材料 | MCP / エージェント |
| `session trace` | 調査目的、source 選択、検索試行、採用・保留・除外理由、未確認事項、次アクションの記録 | エージェント / 後続処理 |
| `最終回答` | その場でユーザーに返す検索概要、候補、今回の確認範囲、調査ログ | ユーザー |
| `調査トレース報告 / handoff report` | session trace と cache を読める形にした判断用レポート | 主エージェント / 人間 |

session trace は復元用、handoff report は判断用です。cache は生データ保管であり、最終回答や調査トレース報告の代わりではありません。

サブエージェント使用時は必須として、調査トレース報告 / handoff report を返します。単独エージェント時は必要に応じて作成します。対象は、長い調査、後で研究ノート化したい調査、件数解釈や採否判断が重要な調査、またはユーザーが依頼した場合です。作成しなかった場合でも、cache / session trace が残っていれば、後から詳細版 report として再構成できます。

### サブエージェント利用について

通常の探索ループ、つまり source 選択、検索語展開、候補判断、次 query の決定は、主エージェントが文脈を持ったまま統合します。一方で、独立した調査線が複数ある場合は、サブエージェント分担をデフォルト寄りに検討します。たとえば、NDL/CiNii の書誌・所蔵確認、Japan Search/文化資源確認、専門領域 Web 補助確認、地域公共図書館・専門資料室導線は並行しやすい担当範囲です。

サブエージェントを使う場合は、対象 `cache_key` / `session_id`、担当範囲、使ってよい source、返してほしい調査トレース報告の形式を固定します。各担当は検索試行、採用/保留/除外理由、本文確認範囲、未確認事項を trace に残し、主エージェントへ brief summary ではなく調査トレース報告 / handoff report を返します。

主エージェントはまず handoff report を読み、必要な場合だけ trace / cache に戻って確認します。そのうえで重複・競合・優先度を整理し、最終判断と回答を統合する single writer になります。`jp-lit-mcp` と同梱 Skills は、単独のエージェントでも調査を進められるように設計しています。

---

## 文献検証モード

文献検証モードは、文献探索用の `jp-lit-research` とは別の `jp-lit-verification` スキルで動きます。他サービスの返答や他セッションの出力を貼り付けて、そこに出てくる日本語文献・資料の実在性・存在を検証できます。

起動フレーズは次のいずれでも発火します。

| パターン | 例                                                                 |
| -------- | ------------------------------------------------------------------ |
| 修飾型   | 「文献検証で」「資料検証で」                                       |
| 起動型   | 「文献実在性調査を始めます」「資料存在確認を始めます」             |
| 単体確認 | 「この文献は本当にある？」「この資料は実在するか」「存在確認して」 |
| 文章渡し | 「文章に出てくる文献（資料）の実在性・存在を確認して」             |

```text
文献検証で、この文章に出てくる文献の実在性を確認してください。
```

このモードでは、文章から文献候補を抽出し、`ndl_search` を第一関門として実在性を確認します。必要な候補だけ個別 source で再確認し、`実在確認済み` / `部分一致` / `非実在の疑い` / `混線の疑い` の表で返します。

### 入力例

```text
文献検証で、次の文章に出てくる文献の実在性を確認してください。

「佐藤花子『近代都市文化の形成』(文化史研究 12号, 2005年) によれば、
 当時の都市生活は郊外住宅地の拡大とともに変化した」
```

### 出力例

| 抽出文献                       | 推定タイプ | 検証結果 | 判定理由                                                                                                                                                            | 確認候補                                                                      |
| ------------------------------ | ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 佐藤花子『近代都市文化の形成』 | 論文       | 部分一致 | `ndl_search` では題名が近い候補を確認できたが、著者名と掲載誌情報が一致しない。実在文献の取り違え、または複数文献の混線の可能性があるため、この段階では確定しない。 | 鈴木一郎「近代都市文化の展開」『文化史研究』12号、2005年（source=ndl_search） |

### この表の見方

- `実在確認済み`: `ndl_search` で題名・著者・年などが十分強く一致した
- `部分一致`: 題名や年は近いが、著者・掲載誌などにずれがある
- `非実在の疑い`: 有力候補が見つからない
- `混線の疑い`: 複数文献の題名・著者・年が混ざっている可能性がある

重要なのは `検証結果` だけでなく `判定理由` と `確認候補` です。各行で、何が一致し、何が一致せず、なぜその判定にしたかを文章で確認してください。`部分一致` や `混線の疑い` では、可能な限り近い候補の著者名・書名・掲載誌または出版社・発行年までその場で示します。

文献探索側でも同様で、候補を返すときは書誌要素だけでなく、関連箇所の短い抜粋をできるだけ添えます。全文検索なら `highlights`、通常検索なら `summary` や目次の一部を使い、「なぜその資料を候補にしたか」がその場で分かるようにします。ページ位置まで必要な場合だけ、続けて `jp_lit_search_pages` で特定します。

### 混在ケースの例

実際には、実在文献・誌名違い・架空書誌・混線が同じ文章に混ざることがあります。たとえば次のような文章です。

```text
文献検証で、以下の文章を検証してください。

「松尾豊『人工知能は人間を超えるか』はAI入門の代表的文献である。
 山本龍彦『生成AIを憲法問題として捉え…』は『日経サイエンス』2023年の記事として引用される。
 佐々木俊尚『生成する公共圏』もよく参照される。」
```

この場合、典型的には次のように返ります。

| 抽出文献 | 検証結果 | 判定理由 | 確認候補 |
| -------- | -------- | -------- | -------- |
| 松尾豊『人工知能は人間を超えるか』 | 実在確認済み | 題名・著者・出版社が一致する書誌を確認できる。 | 松尾豊『人工知能は人間を超えるか ディープラーニングの先にあるもの』KADOKAWA, 2015 |
| 山本龍彦「生成AIを憲法問題として捉え…」 | 部分一致 | 題名と著者は一致するが、確認できた掲載誌は『日経サイエンス』ではなく『月刊ニューメディア』であり、誌名の取り違えがある。 | 山本龍彦「生成AIを憲法問題として捉え国民は主体的に関与・選択を」『New media = 月刊ニューメディア』41(7), 2023-07 |
| 佐々木俊尚『生成する公共圏』 | 非実在の疑い | 著者の関心領域には近いが、この題名の実在書誌を確認できない。 | 佐々木俊尚『キュレーションの時代』ちくま新書, 2011 |

このように、文献検証モードは「完全な架空文献」だけでなく、「文献自体は実在するが誌名や巻号が違う」「著者は本物だが題名だけ生成されている」といった、より見抜きにくい誤りも切り分けます。

---

## まず何を頼めばよいか

Skill を使う場合は、ツール名や source を細かく指定する必要はありません。むしろ、調査の目的・時代・資料種別・欲しい出力を自然な文章で伝える方が、より良い結果が得られます。

```text
文献DBで、明治期の新聞・雑誌で「婦人参政権」に関する文献を探してください。
旧字や当時の表現も試して、見つかったものは確認済み・有力候補に分けて整理してください。
```

「全部調べて」のような依頼は範囲が広すぎるため、source の選択や検索語の展開が難しくなります。少なくとも「時代・分野・資料種別・目的」のどれかを加えると、より的確な調査になります。

### 初めての分野の入口を知りたい

```text
文献DBで、地域雑誌の読者投稿研究を初めて調べます。
編集者が投稿をどう選んだかに関心があります。
用語・研究者・知見が集まる場・原典への入口と、次に読む資料を整理してください。
```

初見調査では、資料から得られた語や論点を使って問いを具体化し、有望な資料の参考文献・注・著者・書評などをたどります。結果は見取り図としてまとめ、確認事項ごとの原文位置、次に読む資料と読む目的、未取得資料、今回区切る理由と再開先を示します。

概要や候補件数を指定すれば、その範囲で簡潔に返します。本文を取得できない資料は確認先を残し、継続調査では既存の見取り図と未確認事項を引き継ぎます。詳しい手順は[初見分野の見取り図 workflow](../skills/jp-lit-research/workflows/field-orientation.md)にあります。

### 文献を探したい

一般的な文献探索は、シンプルに目的を伝えるだけで始められます。

```text
文献DBで、近代日本の労働文化について、論文と図書を探してください。
```

Skill 併用時は、エージェントが依頼内容に応じて `cinii_articles` / `jstage_articles` / `ndl_articles` / `irdb` / `ndl_catalog` / `cinii_books` などを使い分けます。博士論文・学位論文を明示的に探す場合は `cinii_dissertations` も候補にします。

MCP 単体で明示的に使いたい場合は、最初に `jp_lit_start_session` で調査用 `session_id` を発行し、`jp_lit_search` を含む stateful tool へ毎回渡してください。以下の `SID` は、その返り値です。

```text
SID = jp_lit_start_session(research_goal="近代日本の労働文化").session_id
jp_lit_search(session_id=SID, query="近代日本 労働文化")
```

source を指定しない横断検索で一部の source がタイムアウト等になっても、他の source が応答すれば成功分の候補を返します。返り値の `source_errors[]` に失敗 source、`timeout` / `http` / `invalid_payload` / `unknown` の分類、再試行方法が入ります。必要な場合はその `source` を明示して検索し直してください。全 source が失敗したときだけ、横断検索全体が error になります。

---

### 発掘調査報告書を探したい

発掘調査報告書や遺跡・出土遺物を探す場合は、まず IRDB で書誌・摘要・公式公開導線を確認し、NDL Search でより広い書誌・所蔵候補を確認します。

```text
jp_lit_search(session_id=SID, source="irdb", query="栃原岩陰遺跡発掘調査報告書")
jp_lit_get_record(session_id=SID, source="irdb", source_id="/01144/0004756406")
jp_lit_search(session_id=SID, source="ndl_search", query="栃原岩陰遺跡発掘調査報告書")
```

- IRDB の結果は `summary`、`subjects`、DOI、公式 source URL の確認に使います。
- NDL Search は、より広い書誌・所蔵候補の discovery に使います。
- NDL Search では同一報告書を表す複数の hit が返ることがあるため、hit 件数を報告書実数として扱いません。
- PDF リンクが存在しても、PDF 本文を確認済み、または再利用が許可されていることを意味しません。本文確認とリンク先コンテンツの利用条件確認は別に行います。

---

### 参考図書・事典・索引を探したい

レファ協やリサーチ・ナビが、参考図書・レファ本・事典・辞典・書誌・索引・年鑑を示唆した場合は、`ndl_reference_books` を明示指定します。基礎候補の `ndl_search` + `japan_search` を置き換えるのではなく、調べ方案内で必要と分かったときの追加 source です。

```text
jp_lit_search(session_id=SID, source=ndl_reference_books, query="人物事典")
```

`source_metadata.reference_ndc`、`source_metadata.introduction`、`source_metadata.has_introduction`、`source_metadata.reference_book` で候補を選びます。紹介文がないレコードもあるため、`has_introduction=false` を除外根拠にしません。候補一覧だけで所蔵・閲覧可否を判断せず、`jp_lit_get_record` / `jp_lit_get_records` で詳細を確認してから `cinii_books`、カーリル、各館 OPAC に進みます。

`ndl_reference_books` は既定横断外で、sort、期間、`filters.ndl` は未対応です。NDL オープンデータセットの一括取り込みではなく、NDL の公開検索を使う候補探索です。

---

### 別名義や件名を確認したい

別名義や件名の確認が必要な場合は、Web NDL Authorities を使って典拠を確認できます。

```text
色川武大の別名義も含めて探したい。
```

この場合、`jp_lit_resolve_authority(session_id=SID, query="色川武大", type="person")` で筆名・別名義を確認し、名義別に探すか、まとめて探すかを分けて考えます。

件名の場合、上位語・下位語・関連語は調査意図を広げることがあるため、最初から全部を検索語に入れず、必要に応じて使います。

分類から探索語を作りたい場合は、分類記号から件名標目を探せます。件名が弱い古い図書や、最初の検索語が分からない分野では、分類から入ると未知の本を見つけやすくなります。

```text
NDC 596.7 から飲料関係の件名標目を出してください。
```

この場合、`jp_lit_find_authority_terms_by_classification(session_id=SID, classification="596.7", scheme="NDC10")` で件名標目候補を確認し、未知の本を探すための検索語として使います。戦前・古い図書では `NDC6` も検討します。

件名語から図書分類で CiNii Books を広げたい場合は、まず `jp_lit_suggest_classification_codes` で NDC / NDLC を取り出し、`suggested_search` の `filters.cinii.category` を使って `cinii_books` を検索します。

```text
jp_lit_suggest_classification_codes(session_id=SID, term="近代日本文学")
jp_lit_search(session_id=SID, source=cinii_books, query="近代日本文学", filters={cinii:{category:"910.26 KG311"}})
```

これは書誌分類から未知の図書候補を広げるための補助であり、分類だけで主題適合を確定しません。

---

### 研究課題・報告書 PDF を探したい

研究テーマの概況、科研費課題、研究成果報告書 PDF、成果リストの手がかりを探す場合は `jp_lit_search_kaken_projects` を使います。

```text
文献DBで、近世出版文化に関する KAKEN の研究課題と報告書 PDF を手がかりに、次に探す文献検索語を出してください。
```

KAKEN は研究課題と研究成果報告書 PDF の入口です。成果リストに論文・図書・学会発表が出ることがありますが、それらは文献候補として扱い、本文や書誌の確定は CiNii / J-STAGE / IRDB / NDL などで確認します。

`detail_limit` を小さくすると詳細ページ取得を抑えられます。`report_pdf_status="not_checked"` は報告書 PDF が存在しないという意味ではなく、詳細取得を省略した状態です。

---

### 候補を外部書誌 DB で照合したい

NDL / CiNii / J-STAGE / IRDB などで見つけた単一候補について、DOI や title/author/year の一致を補強したい場合は `jp_lit_enrich_record` を使います。

```text
jp_lit_enrich_record(
  session_id=SID,
  title="源氏物語研究",
  authors=["山田太郎"],
  issued_year="2020"
)
```

この tool は検索 source ではありません。新しい候補を広く探すときは `jp_lit_search` を使い、そこで得た候補の外部照合に `jp_lit_enrich_record` を使います。OpenAlex は `OPENALEX_API_KEY` が未設定なら `skipped` になり、Crossref のみで照合します。OpenAlex 側には OA full-text link、PDF、TEI XML content download の機能がありますが、`jp_lit_enrich_record` はそれらを使って本文・PDF・TEI XML を取得せず、書誌照合 metadata のみを返します。`match_confidence=high` は書誌一致が強いという意味で、本文を読んだことや、その文献が研究上重要であることを意味しません。

---

### 書誌や所蔵を確認したい

図書館の所蔵館・書誌情報を調べたいときも、まずは知りたい対象と確認したい範囲を自然言語で伝えます。Skill 併用時は、エージェントが依頼内容に応じて NDL の所蔵情報や大学図書館の所蔵情報を使い分けます。

```text
文献DBで、雑誌『中央公論』の所蔵機関を確認してください。
```

```text
文献DBで、夏目漱石『こころ』の主要な書誌情報と、大学図書館での所蔵状況を確認してください。
```

---

### 検索後に複数候補の詳細を確認したい

検索結果から詳細確認する候補を選び、1件なら `jp_lit_get_record`、同じ source の2〜10件なら `jp_lit_get_records` を使います。`pids` は1〜10件を受け付けますが、1件では単件 tool を優先します。最大10件までで、生の検索結果全件を自動的に詳細化するための tool ではありません。

`source="ndl_digital"` では、1件は `source_id` または `pid`、2〜10件は `source_ids` または `pids` のどちらか一方だけを指定します。PID は canonical な `R100000039-I<PID>` source ID として処理されるため、PID で先に取得したレコードと canonical source ID の batch は単件 cache を共有します。

```text
jp_lit_get_record(session_id=SID, source=ndl_digital, pid="1794357")
jp_lit_get_records(session_id=SID, source=ndl_digital, pids=["1794357", "12237105"])
```

```text
jp_lit_get_records(
  session_id=SID,
  source="ndl_digital",
  source_ids=[
    "R100000002-I000000011084-d1403198",
    "R100000039-I1000732"
  ]
)
```

返り値の `requested_count` は入力した件数、`unique_count` は trim 後の重複を除いた件数です。重複 ID は最初の出現だけを処理し、`items[]` はその入力順を保ちます。各 item は成功時に `status="ok"` と詳細レコード、失敗時に `status="error"` と `error.category` / `error.message` を返します。`error.category` は `not_found` / `invalid_request` / `timeout` / `http` / `invalid_payload` / `unknown` です。一部が失敗しても残りは処理され、`success_count` / `error_count` で部分成功を確認できます。

処理の同時実行数は固定で2です。これは MCP 内で単件詳細取得をまとめる機能であり、上流の一括 API ではありません。単件 cache にない一意 ID は、それぞれ個別に上流 source へ照会します。

batch 全体の独自 cache/session は作らず、成功 item は `jp_lit_get_record` の単件 cache key と session entry を共有します。このため、先に取得済みの単件は batch でも再利用され、batch の成功 item を後から単件で呼ぶ場合も同じ cache を使います。`force_refresh=true` は重複除去後の全一意 ID に適用され、それぞれの単件 cache を無視して再取得します。

`source="ndl_digital"` では、各候補の `content_access.manual_viewing` と `source_metadata.next_digital_library.available` を独立して確認します。前者は公式画面での手動閲覧導線、後者は MCP の次世代デジタルライブラリー OCR 系ツールが利用可能かを表し、一方から他方を推定しません。batch でもブラウザは起動しないため、公式画面を確認する場合は別途ユーザーの許可が必要です。

---

### デジコレ全文から特定の語を探したい

検索経路の違い、ログイン、本文・PDF 確認の全体像は、先に[デジコレ全文検索ガイド](ndl-digital-collections.md)を参照してください。この節では、実際のツール呼び出しと結果の統合方法を説明します。

| ツール                        | 何をするか                                                 |
| ----------------------------- | ---------------------------------------------------------- |
| `ndl_digital`                 | デジコレ資料のメタデータ検索（本文中の語は直接検索しない） |
| `jp_lit_search_fulltext`      | 次世代デジタルライブラリーの OCR 全文から資料を横断検索する |
| `jp_lit_search_pages`         | ヒットした資料の中で、どのページに語があるか特定する       |
| `jp_lit_get_text_coordinates` | 特定ページの OCR テキスト・座標・ページ画像 URL を取得する |

`jp_lit_search_fulltext` はデジコレ本体の検索画面そのものを API 化したものではありません。デジコレ本体まで確認する場合は、次の権限を区別します。

1. **MCP のみ（既定）**: `ndl_digital` と次世代デジタルライブラリー API の OCR 系ツールだけを使います。
2. **未ログイン検索のみ**: 利用者が明示的に許可した場合、公式画面で全文ヒットと公開範囲表示を確認します。
3. **ログイン済み Chrome も使用可**: 2とは別の権限です。利用者が明示的に許可し、自分でログインした既存セッションがある場合だけ、その正規の閲覧権限内で確認します。

「ログイン済みタブがあるから見て」のように、対象タブと利用を明示した指示は許可済みです。エージェントは認証情報を入力せず、MCP は cookie、画像、生成 PDF、保存先 path を受け取りません。公式画面の検索ヒットと、本文画像・資料内検索・PDF生成・保存は別々の状態として記録します。

```text
文献DBで、1925年の官報で普通選挙法の公布に関する記録を探して、ページも特定してください。
```

標準的な流れはこうなります。

```text
jp_lit_search_fulltext(session_id=SID, keyword="普通選挙法 公布")
jp_lit_search_pages(session_id=SID, source=ndl_digital, pid="...", keyword="普通選挙法 公布")
jp_lit_get_text_coordinates(session_id=SID, source=ndl_digital, pid="...", page=...)
```

#### browser観測を同じsessionへ統合する

API tool と `jp_lit_record_ndl_browser_search` に同じ調査 `session_id` を渡し、browser 観測をその調査 session へ記録します。browser login session はデジコレ公式画面の認証状態で、`login_state` は観測時の状態です。どちらも MCP の調査 `session_id` とは別物です。browser agent が公式画面を確認した後、次の record / refine / annotate / export を順に行います。browser の操作方法、認証情報、cookie、画像、生成 PDF、保存先 path は入力しません。

```json
{
  "tool": "jp_lit_record_ndl_browser_search",
  "arguments": {
    "session_id": "2026-09-05-120000-a1b2c3d4",
    "query": "普通選挙法",
    "checked_at": "2026-09-05T12:00:00+09:00",
    "login_state": "logged_in_existing_session",
    "page": 1,
    "reported_total": 1,
    "total_relation": "reported_exact",
    "filters": {
      "access_scopes": ["transmission"],
      "material_types": ["図書"],
      "raw_labels": ["個人送信で閲覧可能"]
    },
    "items": [{
      "pid": "1907653",
      "title": "帝国憲法大要",
      "volume": null,
      "authors": ["斉藤隆夫"],
      "publisher": "憲政公論社",
      "published": "1926",
      "viewer_url": "https://dl.ndl.go.jp/pid/1907653",
      "access_scope": "individual_transmission",
      "access_label": "個人送信で閲覧可能",
      "snippets": [{
        "text": "普通選挙法",
        "locator_type": "koma",
        "locator": "67"
      }],
      "item_fulltext_state": "searched",
      "hit_locations": ["67–73コマ"],
      "content_state": "page_image_checked",
      "print_file_state": "dialog_available"
    }]
  }
}
```

record の返り値にある `cache.cache_key` を控えます。同じ session の candidate result 全体を統合する場合は `session_id`、特定結果だけなら `result_refs` を使います。

```json
{
  "tool": "jp_lit_refine_results",
  "arguments": {
    "session_id": "2026-09-05-120000-a1b2c3d4",
    "combine": "union",
    "key_by": "source_record",
    "limit": 30
  }
}
```

```json
{
  "tool": "jp_lit_annotate_session",
  "arguments": {
    "session_id": "2026-09-05-120000-a1b2c3d4",
    "tool": "jp_lit_record_ndl_browser_search",
    "cache_key": "sha256-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "selected_items": [{
      "source": "ndl_digital",
      "source_id": "R100000039-I1907653",
      "title": "帝国憲法大要",
      "label": "strong_candidate",
      "note": "API/browser/fulltextを同一PIDで統合"
    }]
  }
}
```

```json
{
  "tool": "jp_lit_export_session",
  "arguments": {
    "session_id": "2026-09-05-120000-a1b2c3d4",
    "format": "json",
    "profile": "selected"
  }
}
```

`result_refs` を使う場合は、`[{ "tool": "jp_lit_search", "cache_key": "..." }, { "tool": "jp_lit_search_fulltext", "cache_key": "..." }, { "tool": "jp_lit_record_ndl_browser_search", "cache_key": "..." }]` のように tool と cache key を組にします。`key_by="source_record"` では同じ PID が canonical な `source="ndl_digital"` / `source_id="R100000039-I<PID>"` で一件にまとまり、発見経路と browser observation は失われません。

`jp_lit_search_fulltext` の結果に含まれる `pid` は、そのまま `jp_lit_search_pages` や `jp_lit_get_text_coordinates` に渡せます。`source_id` 経由で OCR を使う場合は、先に `jp_lit_get_record(session_id=SID, source=ndl_digital, source_id=...)` で `source_metadata.next_digital_library.available=true` を確認しておくとスムーズです。

デジコレ本体の検索画面でヒットするのに `jp_lit_search_fulltext` では出ない資料がある場合は、検索漏れではなく収録範囲の差である可能性があります。これは館内限定・送信サービス限定資料だけでなく、デジコレ本体ではログインなしで閲覧できるが次世代デジタルライブラリー API の収録・検索対象ではない資料でも起こりえます。その場合は `ndl_digital` のメタデータ検索と、利用者が許可した範囲の公式画面確認を別々に記録してください。

逆に、`jp_lit_search_fulltext` で 0 件でも、デジコレ本体の全文検索画面まで確認していないなら「デジコレ全文検索で 0 件」とは書かず、「MCP の次世代デジタルライブラリー OCR 検索では 0 件。デジコレ本体の公式検索画面は未確認」のように範囲を限定して書きます。

---

### 古い表記や表記ゆれで探したい

明治・大正期の資料を探す際は、現代的な表記だけでなく、当時の語彙・旧字・関連語も試す必要があります。

```text
文献DBで、明治・大正期の「職業婦人」に関する文献を、当時の表記や関連語も含めて探してください。
```

Skill 併用時は、次のような語群を自動的に試みます。

```text
職業婦人 / 職業女性 / 婦人労働 / 婦人勞働 / 女子職業 / 女子教育 / 婦人問題
```

この種の調査では `ndl_digital`・`jp_lit_search_fulltext`・`ndl_articles`・`ndl_catalog`・`cinii_articles`・`cinii_books`、博士論文まで見る場合は `cinii_dissertations`、必要に応じて `nihu_bridge` を組み合わせます。

---

### 図版・挿絵を探したい

デジコレ収録資料の図版・挿絵を検索したいときは `jp_lit_search_illustrations` を使います。結果には、図版部分を切り出した `illustration_image_url`（IIIF 切り出し URL）が含まれます。

```text
文献DBで、錦帯橋が描かれた浮世絵や図版を探してください。
```

```text
jp_lit_search_illustrations(session_id=SID, keyword="錦帯橋")
```

美術・文化財・博物館資料を扱う場合は、`japan_search` も併用するとカバー範囲が広がります。

---

### 国書DBの本文スニペット・画像タグを探したい

古典籍の書誌・所在を確認する場合は `jp_lit_search(session_id=SID, source=kokusho, query="...")` を使います。国書DB収録資料の本文中の語や画像タグを探す場合は、専用 tool を使い分けます。

| ツール | 何をするか | 注意点 |
| ------ | ---------- | ------ |
| `jp_lit_search(session_id=SID, source=kokusho)` | 国書・古典籍の書誌、著作、所在を検索する | 本文中の語や画像タグは検索しません |
| `jp_lit_search_kokusho_fulltext` | 国書DBの本文スニペットを検索する | 本文全体は取得しません。公式画面で確認してください |
| `jp_lit_search_kokusho_image_tags` | 国書DBの画像タグを検索する | 画像本体は取得せず、タグと画像パス文字列を返します |

```text
jp_lit_search_kokusho_fulltext(session_id=SID, keyword="春")
jp_lit_search_kokusho_image_tags(session_id=SID, keyword="桜")
```

---

### 会議録を探したい

国会・帝国議会の発言記録を探したいときは、専用の source を指定してください。これらは source 未指定の横断検索に含まれないため、明示的な指定が必要です。

| source            | 対象                                           |
| ----------------- | ---------------------------------------------- |
| `kokkai_minutes`  | 戦後の国会会議録（発言単位で検索）             |
| `teikoku_minutes` | 1890〜1947年の帝国議会会議録（発言単位で検索） |

```text
文献DBで、国会会議録で「私的録音録画」と著作権法改正が議論された発言を探してください。
```

```text
jp_lit_search(session_id=SID, source=kokkai_minutes, query="私的録音録画 著作権法改正")
```

---

### 検索結果を整理し直す

文献調査では、

- 今の結果を新しい順にしたい
- オンライン公開だけに絞りたい
- 前回の結果との差分だけ見たい
- 複数回の検索結果をまとめ直したい

ということがよくあります。

こういうときは、まず保存済みの検索結果を再利用します。原則として、いきなり upstream に再検索しません。対象は今の検索結果だけではありません。過去に保存した検索結果も横断検索して、必要なものだけ拾い直し、統合・差分抽出・共通集合化できます。

検索・取得系ツールはキャッシュ優先です。同じ入力の cache がある場合、`force_refresh=true` を明示しない限り上流 API へは再検索しません。cache hit 時は返り値の `cache.saved_at` に保存日時が入り、`cache.refresh_hint` に「上流APIへは再検索していません」と表示されます。

`source_errors` を含む部分成功も正常な検索結果として cache されます。cache に自動 TTL はなく、同一入力を呼び直すだけでは失敗 source に再接続しません。失敗 source だけを `source=...` で再試行するか、横断検索を `force_refresh=true` で取り直してください。

使うツールは次のとおりです。

- `jp_lit_list_cache`
  - ローカル cache の一覧と件数を見る
- `jp_lit_search_cache_index`
  - 保存済み `jp_lit_search` 結果を主題語で横断検索する
- `jp_lit_refine_results`
  - 保存済みの検索結果を、upstream に再接続せずに並び替え・絞り込み・集合演算する
- `jp_lit_export_view`
  - これらの結果をそのまま Markdown / JSON で書き出す
- `jp_lit_prune_cache`
  - 古い cache の削除候補を確認し、必要な分だけ削除する
- `jp_lit_delete_cache`
  - 指定した cache や tool 単位の cache を明示的に削除する

考え方としては、

- `jp_lit_search` は原本を作る
- `jp_lit_search_cache_index` は過去の原本を探し出す
- `jp_lit_refine_results` はその原本を再検索せずに整理し直す
- `jp_lit_export_view` は整理結果をそのまま書き出す
- `jp_lit_prune_cache` は古い原本 cache を確認して掃除する

という流れです。

検索・取得系ツールの返り値に入る `cache.hit=true` は、その呼び出しで保存済み cache を再利用したことを示します。結果整理の原本として使うのは主に `jp_lit_search` の cache ですが、OCR・全文・図版・国書DB本文検索・典拠補助などの cached tool でも、同じ考え方で `cache.saved_at` と再取得導線を確認できます。`jp_lit_refine_results` は既定で整理後の先頭 30 件だけを返します。`include_enrichment=true` を指定した場合も外部 API へは接続せず、保存済み `jp_lit_enrich_record` cache を重複クラスタへ重ねるだけです。

よくある使い方:

```text
今日の検索キャッシュを見せてください。
```

```text
今の検索結果を新しい順に並べ替えてください。
```

```text
前回と今回の検索結果の差分だけ見せてください。
```

```text
過去に保存した「明治期の俳句雑誌」の検索結果も一緒に見て、共通して出るものだけまとめてください。
```

```text
前に近代日本の労働文化で調べた結果も含めて、いまの結果と統合してください。
```

```text
この再抽出結果を Markdown で書き出してください。
```

注意:

- まずは通常の `文献DB` モードで検索し、そのあと必要に応じて結果整理に進むのが自然です
- `jp_lit_refine_results` の結果が 30 件を超える場合は、会話では先頭 30 件だけを返します。その際は「全何件中、どの順で、先頭 30 件を返しているか」を明示します。全件が必要なら、そのまま export します。export すると、並び順・絞り込み条件・全件リストを固定したファイルとして扱えるため、あとから同じ内容を読み直したり、別セッションやサブエージェントに渡して傾向要約・重複確認・採用候補の下読みをさせたりできます
- `jp_lit_prune_cache` は既定で削除候補を表示するだけです。実際に消す場合は `dry_run=false` を指定します
- `jp_lit_delete_cache` や `jp_lit_prune_cache(dry_run=false)` で cache を消すと、あとから `unselected` を含む export や再抽出に使える材料が減ります。必要なら先に export してください
- 全件確認が必要な場合は、まず `jp_lit_export_view` で Markdown / JSON に書き出すのが基本です
- Zotero などへ CSL JSON で渡す前は、重複候補を確認してから採用候補だけを書き出す運用をおすすめします

考え方としては、

- 会話内の結果整理 = 件数確認、上位候補の把握、差分や共通集合の傾向を見るためのもの
- 全件を本格的に見比べる作業 = export 後に別アプリや別セッションで扱うもの

です。結果が大きいときは、会話だけで抱え込まず、まず export してから必要な形で再利用する方が安定します。

重複候補も同じ考え方で扱います。会話内の `jp_lit_refine_results` は既定では重複クラスタを出しません。全件を見比べたい場合は、次のように Markdown / JSON へ書き出してから、採用・除外を確認します。

```text
jp_lit_export_view(
  view="refined_results",
  params={ cache_keys=[...], combine="union", include_enrichment=true },
  export_all=true,
  duplicate_notes=true,
  format="markdown"
)
```

`include_enrichment=true` は任意です。同じ session に `jp_lit_enrich_record` の保存済み照合結果がある場合だけ、cluster に DOI、provider status、`match_confidence`、`matched_cache_keys` を付与します。cluster に載る外部候補は `match_confidence=high` / `medium` に限り、`low` / `none` の候補 DOI は識別子として採用しません。DOI だけで照合した cache は、検索 item 側にも同じ DOI metadata がある場合だけ cluster に結びます。これは書誌一致の補助で、本文確認・本文到達性・重要度評価ではありません。

CSL JSON は Zotero、citeproc、Pandoc などに取り込むための形式なので、検索結果をそのまま全件入れるより、重複候補を先に見てから「使う項目だけ」を出す方が後工程で扱いやすくなります。`duplicate_notes=true` の export は、重複を自動削除する機能ではなく、同じ資料かもしれない候補を並べて確認するための作業台です。確認後に採用する項目を `jp_lit_annotate_session` へ保存し、最後に `jp_lit_export_session(session_id=SID, format="csl-json", profile="selected")` で CSL JSON を作ります。

取り込み前の流れは、だいたい次の形です。

```text
# 1. 保存済み検索結果を統合し、重複候補付きで全件 export
jp_lit_export_view(
  view="refined_results",
  params={ cache_keys=[...], combine="union", include_enrichment=true },
  export_all=true,
  duplicate_notes=true,
  format="markdown"
)

# 2. export を見て、採用する候補だけをセッションに保存
jp_lit_annotate_session(session_id=SID, tool="jp_lit_search", cache_key="...", selected_items=[...])

# 3. 採用候補だけを CSL JSON にする
jp_lit_export_session(session_id=SID, format="csl-json", profile="selected")
```

### 調査セッションの保存・エクスポート

調査の途中や終了後に、候補の整理と書き出しができます。

まずは、次のように自然言語で頼む形を基本に考えてください。

```text
この調査結果を Markdown で書き出してください。
```

```text
採用候補だけを書き出してください。
```

```text
候補から外したものだけ JSON で出してください。
```

```text
前に「明治期の俳句雑誌」で調べたセッションを探してください。
```

```text
過去に近代日本 労働文化で調べた結果を探して、そのセッションを Markdown で書き出してください。
```

エージェントはこの依頼を受けて、内部では `jp_lit_export_session` を呼びます。ツール名を直接書いてもよいですが、通常は自然言語で十分です。
過去セッション検索が必要な場合は、主題やタイトルを覚えているなら `jp_lit_find_sessions` を呼び、必要に応じて `jp_lit_export_session(session_id=...)` を続けて使います。何を調べたかをまず棚卸ししたい場合は `jp_lit_list_sessions` で過去セッションを一覧し、trace や採用候補のあるセッションから再開候補を選びます。

```text
# 最初に調査用IDを発行し、以後の stateful tool に同じ SID を明示する
SID = jp_lit_start_session(research_goal="調査テーマ").session_id

# 検索結果に候補ラベルとメモを付ける
jp_lit_annotate_session(session_id=SID, tool="jp_lit_search", cache_key="...", selected_items=[...])

# 調査目的、source 選択、未確認事項、次アクションをセッションに残す
jp_lit_update_session_trace(session_id=SID, research_goal="...", source_plans=[...], open_questions=[...], next_actions=[...])

# 現在のセッションを履歴に残し、新しい調査セッションを開始する
jp_lit_start_session(research_goal="次の調査テーマ", scope_note="対象期間は明治期")

# 調査結果を exports/ に書き出す（既定は Markdown / full_log）
jp_lit_export_session(session_id=SID, format="markdown", profile="full_log", include_unselected=true)

# 検索条件、確認範囲、次の行動を調査ログとして書き出す
jp_lit_export_session(session_id=SID, format="markdown", profile="research_log")

# 採用候補だけを書き出す
jp_lit_export_session(session_id=SID, format="markdown", profile="selected")

# 採用候補を文献管理・引用処理向けの CSL JSON で書き出す
jp_lit_export_session(session_id=SID, format="csl-json", profile="selected")

# 候補から外したものだけを書き出す
jp_lit_export_session(session_id=SID, format="json", profile="unselected")

# 過去セッションをキーワードで探す
jp_lit_find_sessions(query="明治期 俳句雑誌", limit=10)

# 過去セッションを新しい順に一覧する
jp_lit_list_sessions(limit=20, has_trace=true)

# 見つけた session を指定して再エクスポートする
jp_lit_export_session(session_id="2026-05-01-120000-a1b2c3d4", format="markdown", profile="full_log")

# 再整理した結果をそのまま書き出す
jp_lit_export_view(view="refined_results", format="markdown", output_path="exports/refined-results.md")
```

`jp_lit_update_session_trace` は、明示した調査セッション全体に調査目的、scope、source 選択理由、未確認事項、次アクションを保存します。未確認事項や次アクションが特定候補に紐づく場合は、`open_questions[].evidence_refs[]` / `next_actions[].evidence_refs[]` に `cache_key`、`source_id`、URL、短い根拠メモを残せます。`jp_lit_annotate_session` は、過去に呼んだ検索・書誌取得の結果に `confirmed`（確認済み）/ `strong_candidate`（有力候補）/ `weak_candidate`（弱い候補）のラベルと短いメモを付けます。`selected_items.note` には個別候補の短い理由、`notes` には検索全体の選別理由を入れ、`trace.agent_label` / `trace.task_scope` にはサブエージェントや担当範囲、`trace.search_attempt` / `trace.decisions` / `trace.evidence_scope` には検索試行・採否理由・本文確認範囲を残せます。新しい調査へ切り替えるときは `jp_lit_start_session` を呼び、返された `session_id` を以後の stateful tool へ毎回渡します。新IDは `YYYY-MM-DD-HHMMSS-<8桁hex>` で、旧 `YYYY-MM-DD-HHMMSS` も過去セッション指定時に利用できます。`jp_lit_export_session` と `jp_lit_export_view` は、その内部保存を元に `exports/` 以下へ人間向けビューを書き出します。

`format="csl-json"` は、Zotero、citeproc、Pandoc 系ツール、他の文献管理連携へ渡すための中間形式です。RIS / BibTeX は直接出力せず、必要な場合は Zotero や変換ツール側で変換する方針です。CSL JSON には調査経過を混ぜず、`profile="selected"` を使い、未選別の検索結果をまとめて入れない運用をおすすめします。CSL JSON の `profile="full_log"` は未採用候補を混ぜず、未採用候補だけを確認したい場合は `profile="unselected"` を使います。

### どこに保存されるか

保存先は、MCPサーバーの作業ディレクトリ（cwd）を基準にした次の3つです。通常のnpm導入でも、アプリがMCPプロセスを起動したフォルダが基準になります。

- 原本キャッシュ: `.cache/jp-lit-mcp/cache/v1/`
  - 検索・取得結果の正規化済み payload が、ツール呼び出し結果ごとに増えていきます
- セッション: `.cache/jp-lit-mcp/sessions/`
  - 採用候補、候補ラベル、選別理由メモ、調査経過がセッション単位で蓄積されます
  - `jp_lit_list_sessions` はここに残っている archive session を一覧します
  - `jp_lit_find_sessions` はここに残っている archive session をキーワード検索します
- 明示 export: `exports/`
  - Markdown / JSON / CSL JSON のユーザー向け書き出し先です

AIへ「この調査の保存先を絶対パスで教えてください」と依頼すると、実際の場所を確認できます。exportを依頼するときも保存先の絶対パスを一緒に返してもらいます。後日再開する際は、同じ保存先の調査記録を使うMCPサーバーへ接続してください。

考え方としては、

- `cache/` = 原本
- `sessions/` = エージェントの選別ログ、調査経過、短いメモ
- `exports/` = 人に渡すための整形済みファイル

です。

現在の export profile:

- `full_log`
  - セッション全体。未選別候補も必要に応じて含める
- `selected`
  - ラベル付けした候補だけを出す
- `unselected`
  - 候補に残さなかった項目だけを出す
- `methods`
  - 保存された検索方法をMarkdown / JSONへ出す
- `research_log`
  - 検索概要、今回の確認範囲、調査ログをMarkdownへ出す

### 検索の変化を追う

同じセッションで以前の検索と比較するには、2回目の検索で `force_refresh=true` を指定します。次の例では、まず書誌を検索し、後日その時点の結果を取得します。

```text
jp_lit_search(session_id=SID, source="cinii_articles", query="遊戯 哲学")
jp_lit_search(session_id=SID, source="cinii_articles", query="遊戯 哲学", force_refresh=true)
jp_lit_export_session(session_id=SID, profile="history", format="json")
```

出力先は `exports/<session_id>.history.json` です。各回の `result_ids` が返却順を、`diff.added` と `diff.removed` が前回の候補との差を示します。上位50件から消えた論文は、掲載順位が下がった可能性もあります。部分成功なら `failed_sources` も確認してください。

返り値の `history_checkpoint` を別の場所に保存しておくと、次回の出力時にその値を同名の引数で渡して、前回までの記録を照合できます。出力ファイルを残すには別の `output_path` を指定します。既存出力の更新には `overwrite=true` を使います。[検索履歴の検証](reference.md#検索履歴の検証)に対象と保存条件をまとめました。

### 過去のウェブサイトを調べる

```text
jp_lit_search_warp(session_id=SID, url="https://www.ndl.go.jp/", near="2010-03-01", limit=3)
```

WARP の保存版が指定日に近い順に並びます。`items[].url` で保存版を開き、引用するページの内容と保存日を確認してください。URLごとに保存の有無が異なります。

### 調査ログをMarkdownで書き出す

AIに「このセッションを、検索概要・今回の確認範囲・調査ログつきのMarkdownにしてください」と依頼できます。ツールを直接呼ぶ場合は、実際のセッションIDを指定します。

```json
{"tool":"jp_lit_export_session","arguments":{"session_id":"2026-11-28-100000-a1b2c3d4","profile":"research_log","format":"markdown"}}
```

既定の出力先は `exports/<session_id>.research_log.md` です。同じファイルを再生成するときは `overwrite=true` を指定します。

- **検索概要**には調査目的、対象範囲、利用したDB・経路と結果、ラベル付き候補、経路の計画を表示します。
- **今回の確認範囲**には候補の採否理由と参照先、記録された書誌・要旨・目次・本文などの確認範囲、未確認事項と次の行動を表示します。
- **調査ログ**には保存された各操作の検索語、条件、経路、成否、件数、根拠参照を表示します。APIの観察日時、公式画面・外部Webを確認した日時、結果や注釈の保存日時は、それぞれ記録された箇所に表示します。

提供元の総件数、取得件数、応答に含まれた件数、注釈で申告された抽出件数を別々に読み取れます。取得失敗で値が分からない場合は「不明」、経路計画上の未実行は「未実行」、観察日時や注釈が保存されていない場合は「未記録」と表示します。検索エントリーを残せなかった失敗は、保存済みの未確認事項と次の行動から確認できます。旧セッションで現在のキャッシュを参照する場合は、その出所を表示します。操作はセッションでの保存順に並び、同じ条件の検索は再利用時に更新されることがあります。

### 検索条件と調査方法を保存する

v0.16.0から、従来の検索・cache再利用・候補選別に加えて調査方法を保存できます。既存の `full_log` / `selected` / `unselected` とCSL JSONは引き続き文献候補の出力に使います。`search_context` と `method_snapshot` は追加の任意fieldで、旧cacheや旧sessionをそのまま利用できます。

AIには「この調査の検索条件と取得範囲を、調査方法として保存して」と依頼できます。明示したsessionに対して次のtoolを呼びます。

```json
{"session_id":"2026-10-03-120000-a1b2c3d4","profile":"methods","format":"markdown"}
```

`jp_lit_export_session` のmethodsはMarkdownとJSONに対応します。既定の出力先は `exports/<session_id>.methods.md` または `.json`。`item_count=0`、`search_count` は保存された `jp_lit_search` のentry数です。`include_unselected` を指定しても書誌本文は入りません。CSL JSONは文献候補用のprofileで利用します。

`jp_lit_search.search_context` には取得時のpackage版、検索語の文字種、送信したAPI条件、`ignored_input_fields`、source別の成否と件数が入ります。NDL・CiNii・J-STAGEの条件を記録し、未計測sourceのrequestはnull、件数根拠はunknownです。`reported_total` は提供元が報告した総件数、`fetched_count` は取得件数、`included_count` は最終応答に含めた件数です。横断検索は各sourceから最大30件取得して順に混ぜ、既定48件を返します。totalの合算には同一文献の重複があり、一意文献数とは区別します。

新しいsession entryの `method_snapshot` は、そのsessionが利用した取得時contextとcacheの保存日時を保持します。別sessionによる共有cache更新やcache削除後も、そのsnapshotから出力できます。cache hitは元の版・保存日時を維持します。旧cacheには未記録の条件や現行版を補填しません。

旧cacheに取得時contextがなく、新たな取得条件の記録が必要な場合は、検索時に `force_refresh=true` を明示して上流APIから再取得します。sourceごとの結果は `outcome` と `total_basis` を併読してください。J-STAGEの提供元が失敗を返した場合や件数が欠落した場合、従来の `total=0` だけから成功した0件検索とは判断できません。

methodsの記録単位は検索条件ごとの最新entryです。同じ条件の再利用でentryが更新され、全実行履歴は保証しません。旧entryの `cache_snapshot` は現在のcacheの情報であり、当該session利用時との同一性未保証です。cacheもなければ `input_only` として保存入力と未記録状態を表示します。traceの `source_plans`、`search_attempt`、`evidence_scope` は `agent_annotations` に分け、機械観測と区別します。browser・本文/OCR・TEIなどの対象外tool数はexclusionsに示します。

### 不要になったらどうするか

これらはローカルファイルなので、不要になったら手動で削除できます。

- 検索結果やセッション保存を消したい
  - `.cache/jp-lit-mcp/` を削除
- 古い検索・取得結果の cache だけ確認して消したい
  - `jp_lit_prune_cache(older_than_days=30)` で候補確認
  - 問題なければ `jp_lit_prune_cache(older_than_days=30, dry_run=false)` で削除
- export したファイルだけ消したい
  - `exports/` 以下の該当ファイルを削除

`jp_lit_prune_cache` は原本キャッシュだけを対象にし、セッションや `exports/` は削除しません。削除しても、次に検索や保存を行えば必要なものは再作成されます。ただし、過去の調査ログや候補メモから参照している cache は失われるため、残したいものは先に export しておくのがおすすめです。

Skill 併用時は、エージェントがこれらを調査の締めくくりに自動的に使います。

内部保存は「あとで読み直せる原本」、会話は「判断と要約」を担う、という分担です。そのため、OCR 全文や `raw` payload を会話に持ち回ることは前提にしていません。

---

## MCP 単体で使う場合

MCP 単体でも、Claude / Cursor などのエージェントに自然言語で依頼できます。エージェントが MCP のツール説明を参照して、必要なツールを自動的に呼び出します。

ただし Skill がない場合、source 選択・検索語展開・典拠評価・OCR の扱いはエージェントの一般的な判断に委ねられます。調査手順を安定させたい場合は Skill 併用をおすすめします。

Skill 併用時は、長い調査でも検索結果や OCR 全文を会話へ大量に貼り付けず、要点と次の一手を中心に進めます。重い結果は MCP の内部保存を原本として扱い、断定・引用・候補確定・export 前など必要な場面だけ読み直します。

`文献DBで` は Skill 起動用の合図です。Skill を使わず MCP 単体で進めたい場合は、この合図を付けずに依頼します。必要に応じてツール名や source を明示する方法は、後半の「目的別のよくある使い分け」と「source 一覧」で確認できます。

文献検証モードは別スキルです。使いたい場合は、`文献検証で` / `資料検証で` / `実在するか確認して` などを明示して貼り付け文章を渡してください。

---

### 横断検索について

source を指定しない `jp_lit_search(session_id=SID, query="...")` は横断検索になりますが、対象は限られています。

#### 横断検索に含まれる source

```text
ndl_catalog
ndl_digital
ndl_articles
ndl_articles_online
cinii_articles
cinii_books
jstage_articles
nihu_bridge
```

#### 横断検索に含まれない source（必要なときだけ明示指定）

```text
ndl_search
cinii_dissertations
irdb
jdcat
japan_search
kokkai_minutes
teikoku_minutes
national_archives
jacar
nijl_articles
kokusho
ninjal_bibliography
```

### 専門 DB を明示指定する例

博士論文、日本文学論文、古典籍、日本語研究・日本語教育文献を狙う場合は、既定横断ではなく専門 source を明示します。

```text
jp_lit_search(session_id=SID, source=cinii_dissertations, query="源氏物語 受容")
jp_lit_search(session_id=SID, source=nijl_articles, query="源氏物語 受容")
jp_lit_search(session_id=SID, source=kokusho, query="伊勢物語")
jp_lit_search(session_id=SID, source=ninjal_bibliography, query="日本語教育 文法")
```

- 博士論文・学位論文: `cinii_dissertations`
- 日本文学論文・国文学論文・国文研論文: `nijl_articles`
- 古典籍・国書・写本・版本: `kokusho`
- 日本語研究・日本語教育文献・国語教育文献: `ninjal_bibliography`

これらは専門 DB のメタデータ確認用です。`cinii_dissertations` は CiNii Research に統合された博士論文情報を検索します。`kokusho` の manifest URL や `ninjal_bibliography` の本文リンク URL は保持しますが、manifest 本体、画像本体、OCR、PDF 本文、外部本文は取得しません。

有料 DB、文化資源 DB や地域アーカイブ DB は固定 source 化しません。契約 DB は人間が次に確認する場所として案内し、文化資源・地域アーカイブは `japan_search`、`nihu_bridge`、リサーチ・ナビ、レファ協を入口候補として計画します。

## 主な DB / source の概要

この MCP では、外部 DB や API を `source` という名前で指定します。source ごとに収録対象と得意な調査が異なりますので、目的に応じて使い分けてください。

| source                | どんな DB か                                                              | 向いている調査                                                         | 注意点                                                                                                           |
| --------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `ndl_catalog`         | NDL サーチのうち、NDL 蔵書・公共図書館等の所蔵を探す入口                  | 図書・雑誌の書誌確認、所蔵確認                                         | 本文やデジタル画像が読めるとは限りません                                                                         |
| `ndl_digital`         | NDL デジタルコレクション資料を NDL Search SRU 経由で探すメタデータ source | デジタル化資料、古い図書・雑誌、官報などの書誌・公開範囲確認           | 本文中の語は直接検索しません。OCR 利用可否は detail の `source_metadata.next_digital_library` で確認してください |
| `ndl_articles`        | NDL 雑誌記事索引                                                          | 雑誌記事、古い論文・記事の手がかり                                     | 巻号・ページなどは detail 側の `source_metadata` 確認が必要です                                                  |
| `ndl_articles_online` | NDL 雑誌記事索引オンライン版                                              | オンライン採録記事の検索                                               | 検索のみ。`jp_lit_get_record` は常に null になります                                                             |
| `ndl_search`          | NDL Search 参加機関 100 以上を一括横断する広域 source                     | 存在確認・初動調査。「この資料は本当に存在するか」を広く当たりたいとき | CiNii・J-STAGE はハーベスト済みで書誌が薄く、nihu_bridge は対象外。詳細調査は個別 source で                      |
| `ndl_reference_books` | NDL「参考図書紹介」の候補検索                                               | 参考図書、レファ本、事典、辞典、書誌、索引、年鑑の候補探索             | 既定横断外。紹介文なしもある。sort / 期間 / `filters.ndl` は未対応で、所蔵・閲覧可否は detail 後に別確認           |
| `cinii_articles`      | CiNii Research の論文・記事検索                                           | 学術論文、紀要、研究論文の探索                                         | 本文公開の有無はレコードごとに異なります                                                                         |
| `cinii_dissertations` | CiNii Research の博士論文・学位論文検索                                   | 博士論文、学位論文、研究テーマ周辺の未刊行に近い成果確認               | 既定横断検索には含まれません。本文公開の有無はレコードごとに異なります                                           |
| `cinii_books`         | CiNii Books。大学図書館等の図書・雑誌所蔵検索                             | 大学図書館の所蔵館確認                                                 | holdings が取得できない場合もあります                                                                            |
| `jstage_articles`     | J-STAGE の論文検索                                                        | 国内学協会誌、理工・医学・人文社会系の論文                             | sort は未対応。PDF URL が取れる場合があります                                                                    |
| `irdb`                | IRDB。国内機関リポジトリの横断検索                                        | 紀要、学位論文、研究報告書、機関公開論文                               | 既定横断検索には含まれません                                                                                     |
| `jdcat`               | JDCat。人文学・社会科学系の研究データカタログ                             | 調査データ、統計データ、研究データセット                               | データ本体が無条件公開とは限りません                                                                             |
| `nihu_bridge`         | NIHU Bridge。人間文化研究機構系の専門 DB 横断                             | 国文学・歴史・民俗・日本語学など人文学専門資料                         | 横断検索に含まれます。NIHU 傘下 7 機関 100+ DB を横断します                                                      |
| `nijl_articles`       | 国文学・アーカイブズ学論文DB                                               | 国文学論文、日本文学研究論文、国文研論文                               | 既定横断検索には含まれません。HTML best-effort で、本文・PDF・OPAC 詳細追跡は取得しません                         |
| `kokusho`             | 国書データベース                                                           | 国書・古典籍・写本・版本の著作、書誌、所在確認                         | 既定横断検索には含まれません。manifest URL は保持しますが、manifest 本体・画像・OCR は取得しません                 |
| `ninjal_bibliography` | 日本語研究・日本語教育文献データベース                                     | 日本語研究、日本語教育文献、国語教育文献                               | 既定横断検索には含まれません。本文リンク URL は保持しますが、本文 PDF や外部本文は取得しません                    |
| `national_archives`   | 国立公文書館デジタルアーカイブ                                             | 官庁資料、内閣・太政官・省庁、特定歴史公文書、国立公文書館所蔵資料     | 既定横断検索には含まれません。目録確認用で、画像本体・OCR は取得せず公式レコード URL へ案内します                 |
| `jacar`               | アジア歴史資料センター（JACAR）                                             | 近現代アジア、外交、軍事、旧外地、植民地、朝鮮・台湾・関東州関係資料   | 既定横断検索には含まれません。目録確認用で、画像本体・OCR は取得せず公式レコード URL へ案内します                 |
| `japan_search`        | Japan Search。文化資源メタデータの横断ポータル                            | 美術、文化財、地域資料、博物館資料                                     | 最終確認は元機関 DB で行ってください                                                                             |
| `kokkai_minutes`      | 国会会議録検索 API                                                        | 戦後国会の議論・発言検索                                               | 発言単位で検索します                                                                                             |
| `teikoku_minutes`     | 帝国議会会議録検索 API                                                    | 1890〜1947年の帝国議会の議論                                           | 発言単位で検索します                                                                                             |

> **CiNii 系の認証について**  
> CiNii Research の公式 API 仕様では `appid` が必須です。現在は未設定でも応答する場合がありますが、正式な利用では `CINII_RESEARCH_APP_ID` を設定してください。未設定時も互換性のため `cinii_articles` / `cinii_dissertations` / `cinii_books` の検索を続行し、結果に `CINII_APP_ID_REQUIRED` 警告を付けます。`jp_lit_search_kaken_projects` は同じ `appid` が必須で、未設定では実行できません。実値は Git 管理外のシークレットとして扱います。

> **Crossref / OpenAlex について**
> Crossref / OpenAlex は source 一覧には入りません。`jp_lit_enrich_record` で既存候補を照合する補助 provider です。Crossref は任意で `CROSSREF_MAILTO`、OpenAlex は `OPENALEX_API_KEY` を使います。

> **外部 DB / API の利用条件について**
> 通常の個人調査ではローカルキャッシュとして使う想定ですが、検索結果を蓄積して公開サービス・共有サーバ・常設 bot として複数利用者に提供する場合は、source ごとの表示条件、保存条件、商用利用条件を別途確認してください。特に J-STAGE WebAPI 由来情報は、利用者運営サービスでのサーバ / クラウド上の 24 時間超キャッシュに注意が必要です。詳しくは [データ利用条件メモ](source-usage-conditions.md) を参照してください。

公文書・アジア歴史資料では、`national_archives` は国立公文書館DAの官庁資料・特定歴史公文書、`jacar` は外交・軍事・旧外地・植民地関係資料の目録確認に使います。リサーチ・ナビやレファ協がこれらを推奨している場合も追加候補にします。どちらも通常の文献探索の主力 source ではなく、必要になった場面で明示指定する下位導線です。画像本体や OCR 本文は取得せず、公式レコード URL で最終確認します。

---

### 参考書誌・索引・有料DBでの追加確認

`jp-lit-mcp` は、紙の参考書誌・専門索引・年鑑・事典・館内限定資料や、契約が必要な有料DBには直接接続しません。特に、戦後以降の一般誌・週刊誌・総合雑誌・新聞記事・論壇記事・インタビュー・広告・書評欄などは、オープンな source だけでは抜けることがあります。

この領域が調査目的に関係する場合、またはリサーチ・ナビやレファ協が参考書誌・索引・有料DBを勧めている場合、Skill 併用時は `参考書誌確認` / `要有料DB確認` として、次に人間が確認するとよい資料・DB や検索語案を短く出すことがあります。

- 参考書誌・専門索引・年鑑・目録・事典: 分野ごとの文献一覧、総目次、掲載確認
- ざっさくプラス: 雑誌記事、総合雑誌、論壇誌、一般誌の手がかり
- 大宅壮一文庫: 人物、事件、世相、サブカルチャー、週刊誌・大衆誌の記事
- 新聞系 DB: 朝日クロスサーチ、ヨミダス、毎索、日経テレコン等

これは毎回の注意書きではありません。学術論文・図書・デジタル化資料だけで足りる調査では通常出さず、参考書誌・索引・一般誌・新聞・戦後以降のメディア言説が重要そうなときだけ、未確認領域として示します。

```text
参考書誌確認:
- 雑誌総目次・年鑑・専門索引: "誌名" "特集名" "年代"

要有料DB確認:
- ざっさくプラス: "主題語" "著者名" "誌名"
- 大宅壮一文庫: "人物名" "事件名"
- 新聞系 DB: "事件名" "年月" "地名"
```

### 地方公共図書館・地域資料の追加確認

地方人物・地方紙・地方雑誌・郷土資料では、NDL / CiNii / J-STAGE だけでは資料の所在が薄いことがあります。Skill 併用時は、人物名だけでなく地名、旧地名、出身地、在住地、活動地、発行地、媒体名、団体名から地域候補を作り、地域候補を優先づけたうえで公共図書館の OPAC や所蔵一覧へ進むことがあります。

カーリル図書館MCPが使える環境では、地域候補を整理し、`search_libraries` で地域名・館種・ネットワーク名・専門資料機関名を検索して候補館の `systemid` を得ます。人名はまず出身地・居住地・活動地・郷土人物としての地域を割り、地域から図書館へ進めます。県立図書館を基準点として外さないうえで、該当都道府県立図書館、該当市区町村中央館、県内/広域の図書館ネットワーク、発行地・活動地に対応する中央館、郷土資料室・分館、隣接自治体や旧郡域の館、専門図書館・資料室を組み合わせます。Web 検索はパスファインダー、新聞・雑誌所蔵一覧、郷土資料ページ、カーリルで見つからない文学館・記念館・資料館・資料室、閲覧条件の補助確認に使います。カーリル REST API は ISBN 既知の所蔵確認向きで、人物名・地名・地方紙名によるキーワード蔵書検索には使いません。

地域候補と検索語を JSON で整理したい場合は、Skill 同梱の `scripts/plan-regional-library-search.mjs` を使えます。このスクリプトはカーリルを直接呼ばず、人名から地域を割る query、媒体名・団体名から所蔵館や資料室を探す query、カーリル図書館MCPに渡す前の検索計画を作る補助です。

開発 checkout でカーリル図書館MCPへの live 接続を確認する場合は、この repo の Node smoke script として `npm run smoke:calil-mcp` を使えます。初回はブラウザで OAuth 認可が必要です。Codex CLI で実利用する場合は、`codex mcp add calil --url https://mcp-beta.calil.jp/mcp` と `codex mcp login calil` で直結します。必要なら `oauth_resource = "https://mcp-beta.calil.jp"` や OAuth callback port / URL の固定を使います。カーリルは localhost callback を既定で許可しているため、手元 PC 上の Codex CLI ではこの経路を使えます。初回 OAuth 認可後は通常、新しい Codex セッションから `search_libraries` / `search_books` を呼べます。SSH 先やコンテナ上の Codex から手元ブラウザだけを開く構成では `localhost` の指す先がずれるため、ポートフォワードまたは callback URI の追加相談が必要になりえます。接続できない場合は MCP / OAuth 設定を直し、必要に応じて各館 OPAC、新聞・雑誌所蔵一覧、図書館レファレンス相談を次アクションに残します。

地方紙・地方雑誌は、記事名ではなく媒体名・巻号で所蔵確認するのが基本です。詳しい判断規則は [地方公共図書館・地域資料調査メモ](regional-public-library-research.md)（repo 内パス: `docs/regional-public-library-research.md`）を参照してください。

---

### 次世代デジタルライブラリー系ツール

| ツール                        | 何をするか                                                   | 使いどころ                                 | 注意点                                                                           |
| ----------------------------- | ------------------------------------------------------------ | ------------------------------------------ | -------------------------------------------------------------------------------- |
| `jp_lit_search_fulltext`      | 次世代デジタルライブラリーの OCR 全文を資料横断で検索します  | どの資料に語が出るか探す                   | デジコレ本体の全文検索 API ではありません。「ログインなしで閲覧可能」資料全体も対象ではありません |
| `jp_lit_search_pages`         | 特定資料内で OCR 全文からページを検索します                  | ヒット資料のどのページに語が出るか特定する | `source=ndl_digital` と `pid` または `source_id` が必要です                      |
| `jp_lit_get_text_coordinates` | 特定ページの OCR テキスト・座標・ページ画像 URL を取得します | OCR 抜粋とページ画像で該当箇所を確認する   | OCR は誤認識があるため、重要箇所は画像で確認してください                         |
| `jp_lit_get_fulltext`         | 特定資料の全ページ OCR を取得します                          | 資料全体をまとめて読みたい場合             | 大きな資料では返却が重くなることがあります                                       |
| `jp_lit_search_illustrations` | 次世代デジタルライブラリーの図版・挿絵をテキスト検索します   | 図版・写真・挿絵を探す                     | `illustration_image_url` は図版部分の IIIF 切り出し URL です                     |

NDC で上位分類を絞る場合は、`jp_lit_search_fulltext` に `f_ndc: "9*"` のような前方一致 filter を渡します。`f_ndc: "9"` のような1-2桁の数字だけを渡した場合は、MCP 側で `9*` に正規化します。空文字・空白だけの `f_ndc` は未指定と同じ扱いです。図版種別は上流 `graphictag` filter ではなく、返却後の `graphictags[].tagname` で確認します。

### 国書データベース拡張ツール

| ツール | 何をするか | 使いどころ | 注意点 |
| ------ | ---------- | ---------- | ------ |
| `jp_lit_search_kokusho_fulltext` | 国書DB収録資料の本文スニペットを検索します | 古典籍本文中の語を探す | 本文全体・画像本体・manifest 本体は取得しません |
| `jp_lit_search_kokusho_image_tags` | 国書DBの画像タグを検索します | 古典籍の図像タグ・挿絵モチーフを探す | 画像本体は取得せず、画像パス文字列のみ返します |

---

## 結果の読み方

検索結果を読む際は、source の性質を踏まえることが大切です。

- `ndl_catalog` のヒットは「所蔵・書誌の確認」には強いですが、本文確認には使えません。本文が必要な場合は `ndl_digital` でデジタル化資料を確認し、必要に応じて次世代デジタルライブラリー系の OCR ツールへ進んでください。
- `japan_search` は文化資源の入口として便利ですが、最終的な確認は元機関のレコードで行ってください。
- OCR 全文ヒットだけでは事実の断定はせず、重要な箇所は `jp_lit_get_text_coordinates` の `page_image_url` でページ画像を確認することを推奨します。

---

## 候補確度と本文確認の読み方

Skill 併用時、エージェントは候補の確からしさと本文確認状態を分けて整理します。単独の `確認済み` ではなく、候補ごとに `候補確度:`、`確認:`、`本文:` を併記します。

| ラベル | 意味 |
| ------ | ---- |
| `候補確度: 書誌確認済み` | 題名・著者・発行年・永続 ID などが信頼できる DB で確認できたもの。本文読了は意味しません |
| `候補確度: 有力候補` | 書誌や OCR ヒットはあるが、現物・画像・同名別資料などの確認が残るもの |
| `候補確度: 弱い候補` | タイトル類似・OCR 断片・関連語ヒットなど、追加確認が必要なもの |
| `候補確度: 関連性未確定` | 検索結果には出たが、本文・要旨・目次のいずれでも関連性を確認していないもの |

本文または該当箇所を読んだ場合だけ `確認: 本文` / `本文: 確認済み` と表示します。検索結果だけの資料は `確認: 検索ヒットのみ` として保留します。

---

## 調査がうまくいかない時

なかなか見つからない場合は、以下のような追加依頼を試してみてください。

```text
表記ゆれと旧字を試してください。
```

```text
source ごとに何件ヒットしたか、検索語ごとに整理してください。
```

```text
メタデータ検索ではなく、デジコレ全文検索に切り替えてください。
```

```text
見つからなかった検索語も含めて、調査ログを出してください。
```

「見つからない」という結果自体も調査の成果です。特に所蔵調査では、どの source を確認して見つからなかったかを記録しておくことが重要です。

---

## 調査行動へのフィードバック

`jp-lit-mcp` では、MCP サーバーが検索・取得の道具を提供し、同梱 Skills が主に調査の進め方を組み立てます。分野や扱う資料によって、先に見るべき DB、検索語の作り方、確認済みと未確認の分け方は変わります。

Skills は調査方針や出力形式を安定させるための補助ですが、エージェントが必ずすべての指示を完全に守るとは限りません。調査ログ、本文確認状態、除外候補、検索語の表記ゆれなどに抜けがありそうな場合は、会話の中で追加指示してください。

```text
調査ログも出してください。
```

```text
本文を読んだものと、オンライン入口があるだけのものを分けてください。
```

```text
除外候補と除外理由も見せてください。
```

Skills の調査方法に「まず別の DB を見たほうが良い」「この検索語は不自然」「この種類の資料では断定を避けたい」といった違和感があった場合は、[フィードバックの送り方](feedback.md) を参照してください。

---

## 目的別のよくある使い分け

ここから先は、MCP 単体で source を明示したい場合や、Skill が内部でどのような探索経路を取りやすいかを理解したい場合のリファレンスです。Skill 併用時に、依頼文へこの通りの source 名を書く必要はありません。

### 論文を探す

```text
cinii_articles → jstage_articles → ndl_articles → irdb
```

### 博士論文・学位論文を探す

```text
cinii_dissertations → irdb → ndl_digital
```

### 図書・雑誌を探す

```text
ndl_catalog → cinii_books → ndl_digital
```

### 本文中の語を探す

```text
jp_lit_search_fulltext → jp_lit_search_pages → jp_lit_get_text_coordinates
```

### 図版・挿絵を探す

```text
jp_lit_search_illustrations → japan_search
```

### 古い語・表記ゆれで探す

```text
query expansion → ndl_digital → jp_lit_search_fulltext → nihu_bridge
```

### MCP 単体で明示する場合

Skill を使わずに MCP 単体で進める場合は、必要に応じて source やツール名を明示します。たとえば書誌・所蔵を直接確認したい場合は、次のように依頼できます。

```text
jp_lit_search(session_id=SID, source=ndl_catalog, query="中央公論")
jp_lit_search(session_id=SID, source=cinii_books, query="中央公論")
```

件名・NDC・NDLC から NDL 系 source を絞り込む場合は `filters.ndl` を使えます。

```text
jp_lit_search(
  session_id=SID,
  source=ndl_catalog,
  query="神保町",
  filters={ ndl: { subject: "書籍商", ndc: "024.1" } }
)
```

CiNii Books で件名語から得た NDC / NDLC によって図書候補を広げる場合は、`filters.cinii.category` を使えます。

```text
jp_lit_search(
  session_id=SID,
  source=cinii_books,
  query="近代日本文学",
  filters={ cinii: { category: "910.26 KG311" } }
)
```

`jp_lit_search` の `diagnostics` は、検索結果の読み方に関する警告です。たとえば CiNii で複数語 query が 0 件の場合は、文献が存在しないという意味ではなく、メタデータ AND 検索で落ちた可能性があります。`hint` に沿って表記や source を変えて再検索します。

```text
ndl_catalog で「近代日本 労働文化」を検索して
```

レファレンス協同データベースの調べ方や類似事例を確認したい場合は、`jp_lit_search_guides_manuals` / `jp_lit_search_guides_cases` の結果に含まれる `search_keywords` / `guide_headings` / `answer_process` / `reference_sources` を見て、次の検索語を組み立てます。

NDL リサーチ・ナビの曖昧検索は API / MCP source ではなく、リサーチ・ナビ画面で調べ方案内を探し直すための補助導線です。レファ協 API の `jp_lit_search_guides_manuals` / `jp_lit_search_guides_cases` が薄い場合や、固有名詞 query が表記揺れで不発になりそうな場合は、`https://ndlsearch.ndl.go.jp/rnavi/search?keyword=<検索語>&isFuzzy=true` を確認リンクとして調査ログや次アクションに残します。見つかったページは、資料そのものの根拠ではなく、見るべき DB・索引・参考書誌・検索語を決める材料として扱います。

## 読んだ範囲と次の問いを確かめる

「名簿の店名と所在地を紙面の同じ行で確認し、読めない欄を明記してください。途中で判明した別の問いは、きっかけになった資料と一緒に残してください」と依頼できます。調査ログの「今回の確認範囲」で、どこをどう読み、判断を変えたかをたどれます。調査中に別の問いが生まれたときだけ専用の小見出しが加わります。

## 調査を振り返り、方法を次回試す

「今回の空振りを振り返って、次回試す方法を一つ提案して。調査グループは地域史、課題は地名照合」と依頼する。保存したいときはその旨を伝える。外部のDBなしで利用できる。

1. jp_lit_review_methods に次のJSONを渡す。実際の session_id に置き換える。新しい調査の開始時には session_id を省いて登録済みの方法だけを読む。
2. 候補の根拠を確認し、手順と反例を具体化する。自動候補の根拠を使う場合は signal を含む evidence 全体を転記する。jp_lit_record_method へ2番目のJSONを渡す場合は revision と資料の参照を実際の値にする。
3. 次の調査で該当する方法の id と version を控えてから試す。新しい調査の参照に替え、同じ id の event で op を trial、method の代わりに outcome と method_version（試した版）を指定する。reason に適用前後の差を書く。条件が合わないときは保留し、手順の見直しや廃止は[仕様](reference.md#調査方法の評価と再利用)に従う。

```json
{"mode":"methods","scope":{"project":"地域史","task":"地名照合"},"session_id":"2026-01-01-123456-12345678"}
```

```json
{"mode":"methods","scope":{"project":"地域史","task":"地名照合"},"expected_revision":0,"event":{"op":"add","id":"town","session_id":"2026-01-01-123456-12345678","evidence":{"tool":"jp_lit_search","cache_key":"保存キー","locator":"旧村名を検索した項目"},"reason":"同名の村を取り違えた","method":{"condition":"旧村と現在の町を比べる","action":"市町村の変遷表で郡名と年月を先に照合する","exception":"境界変更の年は同年の地図も確認する"}}}
```
