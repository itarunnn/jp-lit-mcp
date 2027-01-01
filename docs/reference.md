# 技術リファレンス

このページは、`jp-lit-mcp` の MCP ツール仕様、source、環境変数、保存形式、既知の制約を引くためのリファレンスです。使い始めるための説明は [README](../README.md)、調査依頼の出し方は [使い方ガイド](usage-guide.md) を参照してください。

任意CLI `jp-lit-iiif`は[IIIFガイド](iiif-workbench.md)と[JSON呼び出し契約](../skills/jp-lit-iiif/references/workflow.md)を参照してください。利用者が指定した公開manifest・選択画像を扱い、以下のMCP tool/sourceの取得範囲は維持します。IIIF workspaceとMCP sessionは別の記録です。

## 全体仕様

### 調査IDと呼び出し例

検索・取得・照合・典拠補助などのcached toolと、注釈・trace更新・session exportには `session_id` が必須です。先に `jp_lit_start_session` を呼び、返されたIDを保持します。各入力表では、個別の引数に加えてこの共通引数を指定してください。

```text
SID = jp_lit_start_session(research_goal="調査テーマ").session_id
```

以下の呼び出し例は引数の関係を示す擬似コードです。`SID` を取得したIDに置き換え、同じ調査の呼び出しへ毎回明示します。`jp_lit_list_cache` / `jp_lit_search_cache_index` / `jp_lit_refine_results` の `session_id` は任意で、指定すると対象sessionで絞り込みます。

### 検索モデル

`jp_lit_search` は `source` を指定すると個別 source を検索し、指定しない場合は既定の横断検索になります。

- `limit` の上限は 100 件です。
- 個別検索の既定 `limit` は 50 件です。
- 横断検索の既定 `limit` は 48 件です。
- 横断検索では、内部で各 source から最大 30 件ずつ取得し、ラウンドロビンで `limit` 件に絞って返します。
- 横断検索の `page` は 1 のみです。ページングしたい場合は個別 source を指定してください。

横断検索に含まれる source は次の 8 つです。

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

`ndl_search` / `ndl_reference_books` / `cinii_dissertations` / `irdb` / `jdcat` / `japan_search` / `kokkai_minutes` / `teikoku_minutes` / `national_archives` / `jacar` / `nijl_articles` / `kokusho` / `ninjal_bibliography` は、目的がはっきりしているときに `source` を明示して使います。`ndl_reference_books` は参考図書紹介の候補探索、`cinii_dissertations` は博士論文・学位論文、`national_archives` / `jacar` は公文書・外交・軍事・旧外地資料などの下位導線です。`nijl_articles` は国文学論文・国文研論文、`kokusho` は国書・古典籍、`ninjal_bibliography` は日本語研究・日本語教育文献を探すための専門 DB です。通常の文献探索の既定横断には含めません。

### データ量を抑える設計

検索・詳細取得の基本ツールは軽量メタデータを返します。OCR 全文、ページ座標、図版情報、調査セッションの書き出しは専用ツールに分けています。

- 共通スキーマで扱える情報は `title` / `authors` / `issued_at` などのトップレベルに正規化します。
- source 固有の情報は `source_metadata` に保持します。
- 上流 API の生データや重い payload は `raw` やローカルキャッシュに退避します。

## Source 一覧

| source | 検索 API | 詳細 API | 横断 | 主な用途・注意点 |
| ------ | -------- | -------- | ---- | ---------------- |
| `ndl_catalog` | NDL Search SRU | NDL detail JSON | yes | NDL 蔵書・公共図書館等の書誌・所蔵。sort / facets 対応 |
| `ndl_digital` | NDL Search SRU + `dpid=ndl-dl` | NDL detail JSON | yes | デジコレ資料のメタデータ。OCR 利用可否は `next_digital_library` を確認 |
| `ndl_articles` | NDL Search SRU | NDL detail JSON | yes | 雑誌記事索引。詳細取得は CiNii CRID フォールバックあり |
| `ndl_articles_online` | NDL Search SRU | none | yes | オンライン採録記事の検索のみ。詳細取得は常に `null` |
| `ndl_search` | NDL Search SRU | NDL detail JSON | no | NDL Search 参加機関 100 以上の広域検索。存在確認・初動調査向き |
| `ndl_reference_books` | NDL「参考図書紹介」検索 endpoint | NDL detail JSON | no | 参考図書・事典・辞典・書誌・索引・年鑑の候補探索。紹介文・参考NDCを返す。所蔵・閲覧可否は別確認 |
| `cinii_articles` | CiNii OpenSearch | CiNii JSON-LD | yes | 論文・記事。sort は `issued_date` のみ |
| `cinii_dissertations` | CiNii Research OpenSearch | CiNii JSON-LD | no | 博士論文・学位論文。CiNii Dissertations 統合後の CiNii Research 経由。既定横断には含めない |
| `cinii_books` | CiNii OpenSearch | CiNii JSON-LD + holdings | yes | 大学図書館等の図書・雑誌所蔵。`holdings[]` を返す場合あり |
| `jstage_articles` | J-STAGE WebAPI | J-STAGE 記事 HTML meta | yes | 学協会誌。sort 未対応。PDF URL が取れる場合あり。詳細は best-effort |
| `irdb` | IRDB OpenSearch Atom | IRDB 詳細 HTML | no | 機関リポジトリ。`filters.irdb` 対応 |
| `jdcat` | JDCat JSON API | JDCat JSON API | no | 人文学・社会科学系の研究データ。論文・図書の既定横断には含めない |
| `nihu_bridge` | nihuBridge POST | nihuBridge REST | yes | 人文学系専門 DB 横断。`filters.nihu_bridge` 対応 |
| `nijl_articles` | 国文学・アーカイブズ学論文DB検索 HTML | 詳細 HTML | no | 国文学論文・日本文学研究論文の専門目録。HTML best-effort。本文・PDF・OPAC 追跡は取得しない |
| `kokusho` | 国書DB JSON endpoint | 国書DB JSON endpoint | no | 国書・古典籍の書誌、著作、所在、画像公開導線の確認。本文スニペット検索と画像タグ検索は専用 tool を使う。manifest URL は保持するが、manifest 本体・画像・本文全体は取得しない |
| `ninjal_bibliography` | NINJAL文献DB検索 HTML | 詳細 HTML | no | 日本語研究・日本語教育・国語教育文献。本文リンク URL は保持するが、本文は取得しない |
| `national_archives` | 国立公文書館DA検索 HTML | RDF/XML + CSV | no | 特定歴史公文書、官庁資料、内閣・太政官・省庁資料の目録確認。画像本体・OCR は取得しない |
| `jacar` | JACAR検索 HTML | 詳細 HTML + CSV | no | 近現代アジア、外交、軍事、旧外地、植民地、朝鮮・台湾・関東州関係資料の目録確認。画像本体・OCR は取得しない |
| `japan_search` | Japan Search API | Japan Search API | no | 文化資源・美術・地域資料。最終確認は元機関 DB で行う |
| `kokkai_minutes` | 国会会議録 API speech | 国会会議録 API meeting | no | 第1回国会以降の発言検索 |
| `teikoku_minutes` | 帝国議会会議録 API speech | 帝国議会会議録 API meeting | no | 第1〜90回帝国議会の発言検索 |

## 共通スキーマ

### `SearchOutput`

| フィールド | 型 | 説明 |
| ---------- | -- | ---- |
| `query` | string | 実行した検索語 |
| `source` | source \| null | 個別 source。横断検索では `null` |
| `page` | number | 取得ページ |
| `limit` | number | 返却上限 |
| `total` | number | この検索呼び出しでの総件数 |
| `items[]` | `SearchItem[]` | 検索結果 |
| `facets` | object | source が対応する場合のみ |
| `source_errors[]` | `{source, category, message, hint}[]` | source 未指定の横断検索で、一部 source が失敗した場合のみ |
| `cache` | object | キャッシュ状態。`hit=true` の場合は過去保存データの再利用 |

`total` / `limit` / `page` は 1 回の MCP ツール呼び出し単位の値です。Skill が複数回検索して要約する場合は、各検索ごとに読んでください。

source 未指定の横断検索は、1 source 以上が応答すれば成功分の `items` / `total` / `facets` を返します。失敗分は `source_errors[]` の `category` (`timeout` / `http` / `invalid_payload` / `unknown`) で確認し、`source` を明示して再試行できます。応答した source が 0 件を返した場合も、その source は成功扱いです。全 source が失敗した場合だけ tool error になります。

### `SearchItem` / `RecordItem`

| フィールド | 型 | 説明 |
| ---------- | -- | ---- |
| `source` | source | 取得元 source |
| `source_id` | string | 詳細取得に渡す ID |
| `title` / `subtitle` / `title_reading` | string \| null | タイトル系フィールド |
| `authors[]` | `{name, role}[]` | 著者・発言者など |
| `publisher` | string \| null | 出版者・提供者 |
| `journal_title` | string \| null | 掲載誌名。best-effort の source あり |
| `issued_at` / `issued_at_label` | string \| null | 正規化日付と表示用日付 |
| `issued_at_precision` | `day` \| `month` \| `year` \| `unknown` | 日付精度 |
| `summary` | string \| null | 要約・抄録。source により空の場合あり |
| `url` | string \| null | 元レコード URL |
| `availability` | object | `{online, digital_collection}` |
| `material_type` | string \| null | 資料種別 |
| `subjects[]` | string[] | 件名 |
| `table_of_contents[]` | string[] | 目次。source により検索結果にも入る |
| `source_metadata` | object | source 固有情報。検索結果では分類情報などが入る場合あり |

`RecordItem` ではさらに `alternative_titles` / `publication_place` / `language` / `extent` / `identifiers` / `content_access` / `source_metadata` / `raw` を返します。

`content_access`:

| フィールド | 型 | 説明 |
| ---------- | -- | ---- |
| `has_page_images` | boolean | ページ画像ビューアへの導線があるか |
| `has_text_coordinates` | boolean | ページ単位の文字座標を返せるか |
| `viewer_url` | string \| null | 公式ビューア・本文入口 URL |
| `access_note` | string \| null | 上流が返す公開範囲・アクセス注記 |
| `manual_viewing` | object \| null | 自動取得ではなく人間が公式画面で読むための導線。主に `ndl_digital` detail で返る |

`content_access.manual_viewing` がある場合、主なフィールドは `available` / `access_type` / `label` / `note` / `viewer_url` です。`access_type=individual_transmission` は、MCP から OCR 全文を自動取得できなくても、NDL の登録利用者としてログインすれば手動閲覧できる資料を表します。`access_type=library_transmission` は参加館での閲覧導線、`access_type=ndl_onsite_only` は国立国会図書館内端末での閲覧導線です。

### `source_metadata` の代表例

| source | 主なフィールド |
| ------ | -------------- |
| `ndl_search` | `repository_no`, `provider_name`, `identifiers`, `classification` |
| `ndl_digital` | `next_digital_library`, `provider_id`, `provider_name` |
| `cinii_books` | `holding_count`, `holdings[]` |
| `jstage_articles` | `pdf_url`, `article_url` |
| `irdb` search | `source_uri`, `repository_name`, `language`, `record_updated_at`, `journal_issn`, `journal_volume`, `journal_number`, `starting_page`, `ending_page`, `sitereports` |
| `irdb` detail | `irname`, `source_uri`, `repository_name`, `publication_type`, `resource_type`, `record_updated_at`, `journal_issn`, `journal_ncid`, `journal_volume`, `journal_number`, `starting_page`, `ending_page`, `file_url`, `file_urls`, `file_mime_type`, `sitereports.record_id`, `sitereports.record_url`, `sitereports.doi` |
| `nijl_articles` | `nijl_article_id`, `volume`, `serial_number`, `period_classification`, `field`, `nijl_call_number`, `opac_url`, `raw_fields` |
| `kokusho` | `bid`, `wid`, `record_kind`, `work_title`, `collection`, `call_number`, `kansha`, `volumes`, `has_images`, `manifest_url`, `license_url`, `shubetsu` |
| `ninjal_bibliography` | `bibliography_id`, `db_kind`, `library_call_number`, `volume`, `pages`, `keywords`, `fields`, `fulltext_links`, `raw_fields` |
| `kokkai_minutes` / `teikoku_minutes` | 会議・発言単位の識別情報 |
| `national_archives` / `jacar` | `hierarchy`, `call_number`, `holding_institution`, `creator`, `image_count`, `has_images`, `access_restriction`, `raw_csv`。`jacar` には `reference_code` も入る |

`irdb` search の言語は `source_metadata.language` に入ります。`irdb` detail の言語はトップレベルの `RecordItem.language` に入り、`source_metadata` には重複して保持しません。

## MCP ツール

### 検索・詳細取得

#### `jp_lit_search`

日本語文献・資料を検索します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `query` | string | 必須 | 検索キーワード |
| `source` | source | なし | 指定しない場合は既定横断検索 |
| `limit` | number | 横断 48 / 個別 50 | 最大 100 |
| `page` | number | 1 | 横断検索では 1 のみ |
| `sort_by` | string | なし | `title` / `creator` / `issued_date` / `created_date` / `modified_date` |
| `sort_order` | string | なし | `asc` / `desc` |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |
| `issued_from` | string | なし | 発行日・発言日の下限 |
| `issued_to` | string | なし | 発行日・発言日の上限 |
| `filters.irdb` | object | なし | `source=irdb` のときのみ |
| `filters.nihu_bridge` | object | なし | `source=nihu_bridge` のときのみ |
| `filters.jdcat` | object | なし | `source=jdcat` のときのみ |
| `filters.ndl` | object | なし | NDL 系 source のときのみ。件名・NDC・NDLC |
| `filters.cinii.category` | string | なし | `source=cinii_books` のときのみ。NDC / NDLC notation を半角スペース区切りで渡す |

`sort_by` の対応状況:

- `ndl_search` / `ndl_catalog` / `ndl_digital` / `ndl_articles` / `ndl_articles_online`: 対応
- `cinii_articles` / `cinii_dissertations` / `cinii_books`: `issued_date` のみ対応
- `japan_search`: `issued_from` / `issued_to` を `r-tempo` に変換
- `jstage_articles` / `irdb` / `jdcat` / `nihu_bridge` / `national_archives` / `jacar` / `nijl_articles` / `kokusho` / `ninjal_bibliography`: 未対応
- `ndl_reference_books`: 未対応

レスポンスの `cache`:

- `hit`: `true` ならキャッシュヒット
- `cache_key`: 該当キャッシュキー
- `saved_at`: キャッシュ保存時刻（ISO）
- `refresh_hint`: キャッシュヒット時の再検索導線メッセージ。キャッシュ結果では保存日時と「上流APIへは再検索していません」を明示します。

レスポンスの読み方:

| フィールド | 説明 |
| ---------- | ---- |
| `interpretation.matching_basis` | 検索方式の説明の根拠。CiNii の `jp_lit_source_interpretation` は jp-lit が書誌の AND 検索として読む目安。取得時の `search_context.sources[].request.matching_mode` は照合方式の確認が取れず `unknown` の場合がある。個別資料の一致箇所は別途確認する。横断時は `aggregation`、根拠未確認は `unknown` |
| `interpretation.matching_mode` | 検索結果の読み方。CiNii 系は `metadata_conjunction`、横断検索は `aggregated_cross_source` |
| `interpretation.breadth` | `none` / `narrow` / `broad` / `very_broad` |
| `diagnostics[]` | 0 件、ローマ字 query、広すぎる結果などの machine-readable warning |
| `source_errors[]` | 横断検索で失敗した source、分類、利用者向け説明、明示 source での再試行案内 |

`runCachedTool` を使う検索・取得系ツールは、原則として同じ cache 仕様です。`force_refresh` を明示しない限り保存済み cache を優先し、cache hit 時は上流 API へ再接続しません。`force_refresh` は cache key から除外されるため、同じ検索条件の保存済み cache を無視して取り直すスイッチとして働きます。最新データで取り直したい場合だけ `force_refresh=true` を指定してください。

これらの cached tool は外部 source を変更しない非破壊の読み取りですが、cache hit でもローカル session 履歴を更新し、cache miss または `force_refresh=true` ではローカル cache を作成・置換します。そのため ToolAnnotations は環境を変更しない `readOnly` / `idempotent` とせず、`readOnlyHint=false`、`idempotentHint=false`、`destructiveHint=false`、`openWorldHint=true` として公開します。同じ `tool` / `cache_key` を再実行した場合、検索・取得由来の entry metadata は最新値へ更新しますが、`jp_lit_annotate_session` で保存した `selected_items`、`notes`、entry trace は保持します。これらを空にする場合は、同 tool の `selected_items=[]` または `notes=[]` を明示して注釈を更新してください。

一部 source が失敗した横断検索も正常結果として cache されます。現在の cache に自動 TTL はなく、同一入力の cache hit で失敗 source だけを自動再試行しません。`source_errors[].source` を明示して個別検索するか、横断検索全体を `force_refresh=true` で取り直してください。

主な cached tool:

- `jp_lit_search`
- `jp_lit_get_record`
- `jp_lit_enrich_record`
- `jp_lit_search_fulltext`
- `jp_lit_search_pages`
- `jp_lit_get_text_coordinates`
- `jp_lit_get_fulltext`
- `jp_lit_search_illustrations`
- `jp_lit_search_kokusho_fulltext`
- `jp_lit_search_kokusho_image_tags`
- `jp_lit_search_kaken_projects`
- `jp_lit_search_guides_manuals`
- `jp_lit_search_guides_cases`
- `jp_lit_resolve_authority`
- `jp_lit_find_authority_terms_by_classification`
- `jp_lit_suggest_classification_codes`

`saved_at` は保存済み cache の作成時刻であり、今回の呼び出し時刻ではありません。cache hit の場合、保存済み payload を返します。`source_id` から `pid` を解決する OCR 系ツールでも、同じ入力の cache があればその内部確認を再実行しません。

`issued_from` / `issued_to` の対応状況:

- NDL 系: CQL の `dcterms.issued` 範囲条件に変換
- CiNii 系: `from` / `until` に変換
- J-STAGE: `pubyearfrom` / `pubyearto` に変換
- 国会・帝国議会: `from` / `until` に変換。年だけ渡した場合は年初・年末に補完
- NIHU Bridge: `filters.nihu_bridge.period_from` / `period_to` がない場合のみ自動マッピング
- Japan Search: 先頭 4 桁の年だけ使い、`r-tempo` に変換
- IRDB / JDCat / 国立公文書館DA / JACAR: 未対応
- `ndl_reference_books`: 未対応

`filters.irdb`:

| フィールド | 型 | 説明 |
| ---------- | -- | ---- |
| `fulltext` | boolean | 全文ありに絞り込む |
| `title` | string | タイトル |
| `author` | string | 著者 |
| `keyword` | string | キーワード・件名 |
| `journal` | string | 掲載誌 |
| `publisher` | string | 出版者・機関 |

`filters.ndl`:

| フィールド | 型 | 説明 |
| ---------- | -- | ---- |
| `subject` | string | 件名。CQL の `dcterms.subject` 条件に変換 |
| `ndc` | string | NDC。CQL の `dc.subject` 条件に変換 |
| `ndlc` | string | NDLC。`KH286` 形式は `http://id.ndl.go.jp/class/ndlc/KH286` に正規化 |

対応 source は `ndl_search` / `ndl_catalog` / `ndl_digital` / `ndl_articles` / `ndl_articles_online` です。

#### `ndl_reference_books`

NDL「参考図書紹介」の候補を検索する明示指定 source です。参考図書・レファ本・事典・辞典・書誌・索引・年鑑が、レファ協または NDL リサーチ・ナビで示唆された場合に使います。source 未指定の既定8-source横断には含まれません。

```text
jp_lit_search(session_id=SID, source=ndl_reference_books, query="人物事典")
```

検索 item と detail の `source_metadata` には、`reference_book: true`、`reference_ndc: string[]`、`introduction: string | null`、`has_introduction: boolean` を保持します。`introduction` が `null`、`has_introduction` が `false` のレコードもあります。`reference_ndc` は通常の書誌分類 `classification.ndc` と統合しません。

この source では `sort_by`、`sort_order`、`issued_from`、`issued_to`、`filters.ndl` は未対応です。候補一覧から本文、デジタル画像、所蔵、閲覧可否を推定しません。紹介文と参考NDCで候補を選び、`jp_lit_get_record` / `jp_lit_get_records` で詳細を確認してから、`cinii_books`、カーリル、各館 OPAC で所蔵・閲覧条件を別確認してください。

これは NDL オープンデータセットを runtime に一括取り込みする機能ではなく、NDL の公開検索エンドポイントを都度検索する source です。

`filters.cinii`:

| フィールド | 型 | 説明 |
| ---------- | -- | ---- |
| `category` | string | CiNii Books の `category` パラメータ。NDC / NDLC notation を半角スペース区切りで渡す |

対応 source は `cinii_books` だけです。件名語から分類記号を探す場合は `jp_lit_suggest_classification_codes` を使うと、`suggested_category_param` と `jp_lit_search` 呼び出し例を得られます。

`filters.nihu_bridge`:

| フィールド | 型 | 説明 |
| ---------- | -- | ---- |
| `institute` | string[] | `nijl` / `nmjh` / `ninjal` / `ircjs` / `rihn` / `nme` / `nihu` |
| `database` | string[] | DB ID |
| `normalize` | boolean | 異体字同定。`false` で明示的にオフ |
| `period_from` / `period_to` | string | 時期 |
| `bbox` | object | `{lat1, lon1, lat2, lon2}` |

`filters.jdcat`:

| フィールド | 型 | 説明 |
| ---------- | -- | ---- |
| `subject` | string | 件名・トピック |
| `geographic` | string | 調査地域 |
| `contributor` | string | 配布機関 |
| `title` | string | タイトル |
| `temporal` | string | 調査時期 |
| `creator` | string | 作成者・調査機関 |

#### `jp_lit_get_record`

検索結果の詳細レコードを取得します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `source` | source | 必須 | 取得元 source |
| `source_id` | string | 条件付き必須 | 検索結果の `source_id`。`pid` と排他的 |
| `pid` | string | 条件付き必須 | `source=ndl_digital` のデジコレ PID。`source_id` と排他的 |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再取得 |

`source_id` と `pid` はどちらか一方だけを指定します。`pid` は数字だけを受け付け、`source=ndl_digital` 以外では入力検証で拒否されます。`source=ndl_digital` の場合、`source_metadata.next_digital_library` に OCR 系ツールの利用可否が入ります。個人送信対象・図書館送信対象・館内限定など、MCP では自動全文取得できないが公式画面で手動閲覧できる可能性がある場合は、`content_access.manual_viewing` に手動閲覧導線が入ります。

`source=national_archives` / `source=jacar` の場合、目録メタデータ、公式レコード URL、画像数や利用制限などを返します。`source_id` は `national_archives` が数値 ID、`jacar` がレファレンスコードです。画像ファイル本体、IIIF manifest、OCR 本文、ページ単位検索は初期スコープ外です。403 が返る場合は VPN やネットワーク制限の可能性があります。

`source=nijl_articles` の場合、国文学・アーカイブズ学論文データベースの国文学論文 HTML から書誌メタデータを best-effort で抽出します。`source_id` は 8 桁 ID です。詳細は公式レコード URL、掲載誌、巻号、発表年月日、時代分類・分野、国文研請求記号、OPAC 入口 URL を返します。本文・PDF・OPAC 詳細の追加取得は初期スコープ外です。

`source=kokusho` の場合、国書データベースの書誌 JSON から古典籍の書誌・著作・所在メタデータを返します。`source_id` は `bid` です。画像がある資料では `source_metadata.manifest_url` や `license_url` を保持しますが、IIIF manifest 本体、画像本体、OCR、翻刻本文は取得しません。

`source=ninjal_bibliography` の場合、日本語研究・日本語教育文献データベースの HTML から論文・図書の書誌メタデータを best-effort で抽出します。`source_id` は文献IDです。本文リンクがある場合は `source_metadata.fulltext_links` と `content_access.viewer_url` に URL を保持しますが、本文ファイル自体は取得しません。

#### `jp_lit_get_records`

検索後に選別した同じ source の1〜10件について、`jp_lit_get_record` 相当の詳細取得をまとめて実行します。1件だけなら `jp_lit_get_record`、2〜10件なら `jp_lit_get_records` を使います。生の検索結果全件を自動詳細化する tool ではありません。

入力 schema:

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `source` | source | 必須 | 全 `source_ids` または `pids` に共通する取得元 source |
| `source_ids` | string[] | 条件付き必須 | 1〜10件。各 ID を trim し、重複は最初の出現だけを処理。`pids` と排他的 |
| `pids` | string[] | 条件付き必須 | `source=ndl_digital` のデジコレ PID を1〜10件。`source_ids` と排他的 |
| `force_refresh` | boolean | `false` | `true` で全一意 ID の単件 cache を無視して upstream 再取得 |

`source_ids` と `pids` はどちらか一方だけを指定します。`pids` は数字だけの PID を1〜10件受け付け、`source=ndl_digital` 以外では入力検証で拒否されます。

出力 schema:

| フィールド | 型 | 説明 |
| ---------- | -- | ---- |
| `source` | source | 入力と同じ source |
| `requested_count` | integer | 重複を含む入力件数 |
| `unique_count` | integer | trim 後の重複を除いた処理件数 |
| `success_count` | integer | `status="ok"` の件数 |
| `error_count` | integer | `status="error"` の件数 |
| `items` | object[] | 重複除去後の入力順を保つ item |

`items[]` は `source_id` と `status` を必ず持ちます。成功 item は `status="ok"` と `record` を返し、`record.cache` には `jp_lit_get_record` と同じ cache 情報が入ります。失敗 item は `status="error"` と `error.category` / `error.message` を返します。一部の ID が失敗しても他の ID は処理を続けるため、結果全体は部分成功になりえます。

| error category | 意味 |
| -------------- | ---- |
| `not_found` | 該当レコードが見つからない |
| `invalid_request` | `source_id` を指定 source の詳細取得に利用できない |
| `timeout` | 上流 source の応答がタイムアウトした |
| `http` | 上流 source への HTTP リクエストが失敗した |
| `invalid_payload` | 上流 source の応答形式を処理できない |
| `unknown` | 上記以外の予期しないエラー |

重複除去後の item は固定 concurrency 2 で処理します。完了順にかかわらず `items[]` は最初の出現順を保ち、`items.length = unique_count`、`success_count + error_count = unique_count` です。

これは MCP 側で単件照会をまとめる機能であり、上流の一括 API ではありません。cache miss または `force_refresh=true` の一意 ID ごとに、個別の外部照会が発生します。

`jp_lit_get_records` は `CACHED_TOOL_NAMES` に独立した cache namespace を持ちません。各成功 item は `jp_lit_get_record` の cache key と session entry を使います。batch 全体を表す cache key や session entry は作成しません。`force_refresh=true` は重複除去後の全一意 ID に適用され、それぞれの単件 cache を無視します。

batch の cache miss は単件取得と同じ上流への個別照会経路を使い、ブラウザは起動しません。`source=ndl_digital` では、候補ごとに `content_access.manual_viewing` と `source_metadata.next_digital_library.available` を独立して確認してください。前者は人間が公式画面で読む導線、後者は MCP の次世代デジタルライブラリー OCR 系ツールの利用可否であり、`next_digital_library.available=false` と `manual_viewing.available=true` は両立します。

### 外部書誌照合

#### `jp_lit_enrich_record`

既に見つけた単一文献候補を Crossref / OpenAlex で照合し、DOI・タイトル・著者・刊行年の一致根拠と `match_confidence` を返します。`jp_lit_search` の source ではなく、NDL / CiNii / J-STAGE / IRDB などで得た候補の書誌確認を補強する非破壊 tool です。外部 source は変更しませんが、他の cached tool と同じくローカル cache と session 履歴を更新します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `doi` | string | なし | DOI。URL 形式や `doi:` 接頭辞でも可。指定時は DOI 照合を優先 |
| `title` | string | なし | DOI がない候補のタイトル照合に使う |
| `authors` | string[] | `[]` | title-only 照合の補助。姓名の空白差は吸収する |
| `issued_year` | string | なし | title-only 照合の補助 |
| `providers` | string[] | `["crossref", "openalex"]` | `crossref` / `openalex` |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再照合 |

返り値には `providers.crossref` / `providers.openalex` の `status`、`matches[]`、全体の `caution` が含まれます。`match_confidence=high` は書誌要素の一致が強いという意味で、本文到達性・本文読了・研究上の重要度を保証しません。OpenAlex は `OPENALEX_API_KEY` が未設定なら `status="skipped"` になり、Crossref だけで処理を続けます。

```json
{
  "doi": "https://doi.org/10.xxxx/example",
  "title": "源氏物語研究",
  "authors": ["山田太郎"],
  "issued_year": "2020"
}
```

### 国書DB 本文・画像タグ

#### `jp_lit_search_kokusho_fulltext`

国書データベースの全文検索 endpoint から、翻刻/OCR 系の本文スニペットを検索します。`jp_lit_search_fulltext` は NDL デジタルコレクション用なので、国書DB収録本文を探す場合はこちらを使います。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `keyword` | string | 必須 | 本文スニペット検索語 |
| `limit` | number | 20 | 最大 100 |
| `page` | number | 1 | 上流配列を tool 側で slice するページ番号 |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |

主な出力は `bid` / `koma` / `line` / `snippet` / `viewer_url` / `biblio_url` / `work_title` / `authors` です。本文全体、manifest 本体、画像本体は取得しません。スニペットは本文確認済みではなく、公式画面で確認するための手がかりとして扱います。

#### `jp_lit_search_kokusho_image_tags`

国書データベースの画像タグ検索 endpoint から、図像タグ・コマ・書誌メタデータを検索します。`jp_lit_search_illustrations` は NDL 図版検索なので、国書DBの画像タグを探す場合はこちらを使います。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `keyword` | string | 必須 | 画像タグ検索語 |
| `limit` | number | 20 | 最大 100 |
| `page` | number | 1 | 国書DB側のページ番号 |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |

主な出力は `bid` / `koma` / `tag_texts` / `image_paths` / `viewer_url` / `biblio_url` / `work_title` / `authors` です。`image_paths` は上流が返す画像パス文字列であり、MCP は画像 URL 本体や IIIF image API を取得しません。

### 調べ方・類似事例

#### `jp_lit_search_kaken_projects`

KAKEN の研究課題を検索し、研究テーマ、キーワード、研究成果報告書 PDF、成果リストの手がかりを返します。文献検索 source ではなく、テーマ把握・検索語展開・報告書 PDF 到達のための補助ツールです。成果リストに論文・図書・学会発表が含まれる場合も、それらは文献候補として扱い、CiNii / J-STAGE / IRDB / NDL などで確認してください。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `query` | string | 必須 | 研究課題を探す検索語 |
| `limit` | number | 10 | 最大 20 |
| `page` | number | 1 | 1 始まり |
| `detail_limit` | number | 5 | 詳細ページを取得して報告書 PDF / 成果 preview を補完する件数。最大 10。`0` なら詳細未確認 |
| `researcher_name` | string | なし | 研究者名での絞り込み補助 |
| `from_fiscal_year` / `to_fiscal_year` | number | なし | 助成期間の範囲指定 |
| `include_outputs` | boolean | true | 成果 preview を返すか |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |

返り値では `detail_fetched` / `detail_omitted_reason` / `report_pdf_status` を必ず確認してください。`report_pdf_status="not_checked"` は PDF が無いという意味ではなく、詳細取得を省略した状態です。

このツールは KAKEN OpenSearch API を使うため、環境変数 `CINII_RESEARCH_APP_ID` が必須です。未設定では実行できません。値には CiNii Research の API 利用登録で取得する `appid` を入れます。CiNii Research / CiNii Dissertations / CiNii Books と同じ NII / CiNii 系の `appid` を利用します。

#### `jp_lit_search_guides_manuals`

レファレンス協同データベースの調べ方マニュアルを検索します。書誌候補そのものではなく、どの資料・索引・参考図書から始めるかの手がかりを得るためのツールです。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `query` | string | 必須 | 調べたいテーマ |
| `limit` | number | 10 | 最大 20 |
| `page` | number | 1 | 1 始まり |
| `lib_id` | string | なし | 特定館コード |
| `lib_group` | string | なし | `public` / `univ` / `special` / `school` / `archive` / `ndl` / `other` |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |

返り値では `search_keywords` / `guide_headings` を次の検索語作成に使います。

#### `jp_lit_search_guides_cases`

レファレンス協同データベースのレファレンス事例を検索します。類似質問、回答プロセス、参考資料を調査の次の一手として参照します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `query` | string | 必須 | 類似事例を探したいテーマ・語句 |
| `limit` | number | 10 | 最大 20 |
| `page` | number | 1 | 1 始まり |
| `lib_id` | string | なし | 特定館コード |
| `lib_group` | string | なし | `public` / `univ` / `special` / `school` / `archive` / `ndl` / `other` |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |

返り値では `answer_process` / `reference_sources` を確認します。

### NDL デジタルコレクション OCR・図版

検索経路、ログイン、本文・PDF 状態の考え方は[デジコレ全文検索ガイド](ndl-digital-collections.md)にまとめています。この節は MCP の引数・返り値を確認するための技術リファレンスです。

OCR 系ツールは次世代デジタルライブラリー API の収録資料に対応します。`jp_lit_search_fulltext` はデジコレ本体の全文検索を網羅せず、デジコレ本体の全文検索結果を取得する公開・文書化 API でもありません。公式画面の安定した全件収集は保証しません。画面内部 endpoint は、MCP の通常機能・配布 package・公開 workflow へ組み込みません。

`source_id` 経由で呼ぶ場合は、先に `jp_lit_get_record(session_id=SID, source=ndl_digital, source_id=...)` で `source_metadata.next_digital_library.available=true` を確認してください。`jp_lit_search_fulltext` / `jp_lit_search_illustrations` の結果に含まれる `pid` は、そのまま OCR 系ツールへ渡せます。

#### `jp_lit_search_fulltext`

次世代デジタルライブラリー収録資料を OCR 全文テキストから検索します。これはデジコレ本体の全文検索 API ではなく、デジコレ本体の「ログインなしで閲覧可能」資料全体を検索するものでもありません。公式検索画面でヒットする資料が結果に出ないことがあります。

0 件の場合も「次世代デジタルライブラリー OCR 検索では 0 件」と扱い、デジコレ本体の公式検索画面を確認していない限り「デジコレ全文検索で 0 件」とは表現しません。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `keyword` | string | 必須 | 検索語 |
| `searchfield` | string | `contentonly` | `contentonly` / `metaonly` / `all` |
| `size` | number | 20 | 最大 100 |
| `from` | number | 0 | オフセット |
| `f_ndc` | string | なし | NDC 分類 filter。上位分類は `9*` のような前方一致で指定する。`9` のような1-2桁の数字だけを渡した場合は `9*` に正規化する。空文字・空白だけなら未指定扱い |
| `fc_is_classic` | boolean | なし | 古典籍資料 |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |

主な出力は `pid` / `viewer_url` / `title` / `responsibility` / `publisher` / `published` / `publishyear` / `ndc` / `bib_id` / `call_no` / `page_count` / `is_classic` / `highlights` です。

#### `jp_lit_record_ndl_browser_search`

browser agent がデジコレ公式画面で観測した一回の全文検索候補を検証し、local cache と指定した調査 session に保存します。MCP 本体はブラウザ・ログイン・外部通信を行いません。未ログインでも公式画面の全文検索候補は確認できますが、個人送信の本文画像などは利用者が許可した既存ログイン済み session が必要です。`ndl_onsite_only` はログインしても遠隔閲覧できません。

エージェントは認証情報を入力せず、MCP は cookie を受け取りません。CAPTCHA・アクセス制限を回避せず、画像、スクリーンショット、PDF 本体、保存先 path は入力・cache保存の対象外です。

| 引数 | 型 | 説明 |
| --- | --- | --- |
| `session_id` | string | 保存先の調査 session。必須 |
| `query` | string | 公式画面で使った検索語 |
| `checked_at` | ISO 8601 | offset 付きの観測日時 |
| `login_state` | enum | `logged_out` / `logged_in_existing_session` |
| `page` | number | 観測した結果ページ。1始まり |
| `reported_total` | number \| null | 画面上の総件数。読めなければ `null` |
| `total_relation` | enum | `reported_exact` / `reported_approximate` / `observed_lower_bound` |
| `filters.access_scopes[]` | enum[] | `public` / `transmission` / `ndl_onsite_only` |
| `filters.material_types[]` | string[] | 画面で指定した資料種別 |
| `filters.raw_labels[]` | string[] | 画面で確認した filter 表示 |
| `items[]` | array | 観測した候補。最大100件 |

各 item は `pid`、`title`、`volume`、`authors`、`publisher`、`published`、`viewer_url`、`access_scope`、`access_label`、`snippets`、`item_fulltext_state`、`hit_locations`、`content_state`、`print_file_state` をすべて指定します。`access_scope` は `public` / `transmission_unspecified` / `individual_transmission` / `library_transmission` / `ndl_onsite_only` / `unknown` です。

`snippets` は item ごとに最大5件、各 snippet の `text` は最大500文字です。`locator_type` は `content_index | koma | filename | unknown` の4値です。`locator` は `string | null` で、画面に表示された locator を記録できない場合は `null` を使います。

検索ヒット、資料詳細、本文画像、資料内全文検索、印刷ダイアログ、PDF生成、保存は別状態です。

| field | enum | 意味 |
| --- | --- | --- |
| `item_fulltext_state` | `not_checked` / `unavailable` / `available` / `searched` | 資料内全文検索の確認状態 |
| `content_state` | `not_checked` / `restricted` / `viewer_available` / `page_image_checked` | 本文画像の確認状態。`page_image_checked` だけが実見済み |
| `print_file_state` | `not_checked` / `unavailable` / `dialog_available` / `generation_requested` / `pdf_ready` / `saved` | 印刷ダイアログ、生成依頼、PDF生成済み、保存済みの状態 |

観測後の record 入力例:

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
      "snippets": [{ "text": "普通選挙法", "locator_type": "koma", "locator": "67" }],
      "item_fulltext_state": "searched",
      "hit_locations": ["67–73コマ"],
      "content_state": "page_image_checked",
      "print_file_state": "dialog_available"
    }]
  }
}
```

output item は `source="ndl_digital"`、`source_id="R100000039-I<PID>"` へ正規化され、`source_metadata.candidate_origins=["ndl_digital_browser"]` と `browser_observations[]` を持ちます。再確認時は新しい `checked_at` で別観測を保存します。

#### `jp_lit_search_pages`

特定資料内のページを OCR 全文から検索します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `source` | source | 必須 | `ndl_digital` のみ |
| `source_id` | string | なし | `pid` と排他 |
| `pid` | string | なし | `source_id` と排他 |
| `keyword` | string | 必須 | 検索語 |
| `size` | number | 20 | 最大 100 |
| `from` | number | 0 | オフセット |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |

#### `jp_lit_get_text_coordinates`

特定ページの OCR テキスト、座標、ページ画像 URL を取得します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `source` | source | 必須 | `ndl_digital` のみ |
| `source_id` | string | なし | `pid` と排他 |
| `pid` | string | なし | `source_id` と排他 |
| `page` | number | 必須 | 1 始まりのページ番号 |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再取得 |

出力の `page_image_url` は IIIF 画像 URL です。`coordjson` の座標はフルサイズ画像のピクセル座標なので、リサイズ画像で使う場合はスケーリングが必要です。cached tool なので、出力には `cache` も含まれます。

#### `jp_lit_get_fulltext`

特定資料の全ページ OCR JSON を取得します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `source` | source | 必須 | `ndl_digital` のみ |
| `source_id` | string | なし | `pid` と排他 |
| `pid` | string | なし | `source_id` と排他 |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再取得 |

出力は `pid` / `pages` / `raw` / `cache` です。大きい資料では返却が重くなることがあります。

#### `jp_lit_search_illustrations`

次世代デジタルライブラリー全資料の図版・挿絵をテキストキーワードで検索します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `keyword` | string | 必須 | 検索語 |
| `size` | number | 20 | 最大 100 |
| `from` | number | 0 | オフセット |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |

`items[]` には `pid` / `page` / `x` / `y` / `w` / `h` / `graphictags` / `page_image_url` / `illustration_image_url` が含まれます。`illustration_image_url` は IIIF `pct:x,y,w,h` で図版部分を切り出した直リンクです。

上流検索語には Illustration API の `keyword2vec` を使います。`q-contents` や `graphictag` は検索パラメータとして採用せず、図版種別を確認する場合は返却後の `graphictags[].tagname` を見ます。

### jp_lit_search_warp

国立国会図書館の [WARP 公式ヘルプ第7章](https://warp.ndl.go.jp/info/help)に基づき、公開サイトの元URLを1件だけ TimeMap で照会します。`session_id` と `url` が必須です。標準ポートの HTTP(S) ドメイン名を使い、認証情報、クエリ、フラグメント、機密情報を含むURLは渡さないでください。

- `near` は YYYY-MM-DD（UTC 0時）。近い順、同距離なら古い順です。省略時は新しい順です。`limit` は1〜100、既定20。再照会は `force_refresh=true` です。
- `total` は取得した TimeMap の保存時点数、`first` と `last` は最古と最新の保存日時です。`items` は各保存版の `captured_at`（UTC）、`source_id`（元URL内での14桁の保存時点）、`url`（公式リンク）を持ちます。
- 1プロセス内で直列実行し、通信終了後に3秒以上間隔を空けます。本文の上限は2 MiB、待ち時間は20秒です。応答の拒否や転送、不正な保存リンクはエラーとして扱い、保存ページの本文は取得しません。

### 典拠・分類補助

#### `jp_lit_resolve_authority`

Web NDL Authorities を使って、人名・団体名・件名などの典拠候補を確認します。文献そのものを検索する source ではなく、検索語展開・別名義確認・件名確認のための補助ツールです。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `query` | string | 必須 | 典拠検索語 |
| `type` | string | `all` | `person` / `corporate` / `subject` / `uniform_title` / `genre` / `all` |
| `limit` | number | `5` | 最大 20 |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |

人名の `items[].name_variants` は各典拠について検索候補を最大64件返します。`term` は検索語、`authority_uri` は根拠となる典拠、`basis` は由来です。典拠由来の標目・別名義・読み・ローマ字・別表記は順に `preferred`、`linked_name`、`reading`、`romanized`、`alternate` です。かな変換、ローマ字の長音記号省略・姓名の順序変更、対応表による漢字一字の置換は `kana_conversion`、`romanization_variant`、`kanji_variant` です。同姓同名の人物の同定には著作や活動年代も確認してください。

人名・団体名では、同一人物・同一団体の別名義を `same_identity_names` に入れます。色川武大のように筆名が別典拠としてリンクされている場合、`阿佐田, 哲也` などは `same_identity_names[].relation="pseudonym"` として返ります。

件名では、上位語・下位語・関連語を `broader_terms` / `narrower_terms` / `related_terms` に分けます。これらは検索範囲を広げる可能性があるため、`search_hints.reference_terms` として参考扱いにします。

#### `jp_lit_find_authority_terms_by_classification`

Web NDL Authorities を使って、NDC などの分類から対応する件名標目を探します。分類しか分からない分野で、未知の本を探すための探索語候補を得る補助ツールです。特に古い図書では件名が付与されていない場合があるため、分類は主題探索の重要な入口になります。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `classification` | string | 必須 | 分類記号。例: `596.7` |
| `scheme` | string | `NDC10` | `NDC10` / `NDC9` / `NDC8` / `NDC6` |
| `limit` | number | `20` | 最大 50 |
| `force_refresh` | boolean | `false` | `true` でキャッシュを無視して upstream 再検索 |

分類から得た件名標目は正解リストではなく探索語候補です。分類範囲が広い場合や NDC の版が異なる場合は、調査意図に合わせて絞り込んでください。実際の文献検索では、分類前方一致、出版年、所蔵場所、資料種別などとの掛け合わせが有効です。

#### `jp_lit_suggest_classification_codes`

Web NDL Authorities で件名語から NDC / NDLC 分類記号を探し、CiNii Books の `category` filter に渡せる `suggested_category_param` を返します。

主な使い方:

```text
jp_lit_suggest_classification_codes(session_id=SID, term="近代日本文学", schemes=["NDC10","NDLC"])
jp_lit_search(session_id=SID, source=cinii_books, query="近代日本文学", filters={cinii:{category:"910.26 KG311"}})
```

`total_codes` は `max_codes` で切り詰める前に見つかった distinct な分類記号数、`used_codes` は実際に `suggested_category_param` に使った分類記号リストです。`suggested_search` には上の `jp_lit_search` 呼び出し例が入ります。分類記号は未知の本を広げる補助線であり、候補の書誌確定や所蔵確認は `jp_lit_get_record` と公式ページで再確認します。分類記号が既に分かっていて件名語を探す場合は `jp_lit_find_authority_terms_by_classification` を使います。

### 調査セッション

検索結果や詳細取得結果はキャッシュに保存され、候補の選別結果はセッションに保存できます。重い OCR / 全文 / 図版 payload は session 側に重複保存せず、cache key 参照で扱います。

ここでいう `session_id` は調査案件を指す jp-lit のアプリケーション側 ID で、HTTP transport の `Mcp-Session-Id` とは別物です。新しい調査では `jp_lit_start_session` の返り値を保持し、検索・取得・照合・典拠補助などの cached tool と `jp_lit_annotate_session` / `jp_lit_update_session_trace` / `jp_lit_export_session` へ毎回明示します。`current.json` はローカル互換用 mirror であり、tool の暗黙 routing には使いません。

#### `jp_lit_start_session`

現在のセッションを履歴として保持したまま、新しい調査セッションを開始します。新しいセッションIDは `YYYY-MM-DD-HHMMSS-<8桁hex>` 形式です。既存データとの互換性のため、過去セッションを指定する引数では旧 `YYYY-MM-DD-HHMMSS` 形式も受理します。

| 引数 | 型 | 説明 |
| ---- | -- | ---- |
| `research_goal` | string | 新しい調査セッションの目的（任意） |
| `scope_note` | string | 新しい調査セッションの範囲、除外範囲、前提（任意） |

返り値には新しい `session_id`、`created_at`、初期 `trace` が含まれます。旧セッションの候補やtraceは新セッションへコピーせず、`jp_lit_list_sessions` / `jp_lit_export_session(session_id=...)` から引き続き参照できます。

#### `jp_lit_annotate_session`

既存の検索・書誌取得結果に候補ラベルとメモを保存します。

| 引数 | 型 | 説明 |
| ---- | -- | ---- |
| `session_id` | string | 保存先の調査セッション。必須 |
| `tool` | string | 対象ツール名 |
| `cache_key` | string | 対象キャッシュキー |
| `selected_items[]` | array | 採用候補 |
| `selected_items[].label` | string | `confirmed` / `strong_candidate` / `weak_candidate` |
| `notes[]` | string[] | 任意の調査メモ |
| `trace.agent_label` | string | サブエージェントや担当名 |
| `trace.task_scope` | string | 担当範囲 |
| `trace.search_attempt` | object | 検索試行。source / query / 目的 / total / 取得件数 / 抽出件数 / outcome |
| `trace.decisions[]` | array | 採用・保留・除外・重複・要追加確認の理由 |
| `trace.evidence_scope[]` | array | 候補ごとの本文・要旨・目次・メタデータ確認範囲 |

#### `jp_lit_update_session_trace`

調査セッション全体の調査経過を保存します。候補ごとの採否や本文確認範囲は `jp_lit_annotate_session.trace` に残します。

| 引数 | 型 | 説明 |
| ---- | -- | ---- |
| `session_id` | string | 更新先の調査セッション。必須 |
| `research_goal` | string | 調査目的 |
| `scope_note` | string | 調査範囲や制約 |
| `source_plans[]` | array | source 選択ログ。`source`、`status`、`reason`、`expected_contribution` |
| `open_questions[]` | array | 未確認事項。必要に応じて `evidence_refs[]` に `cache_key` / `source_id` / URL を残す |
| `next_actions[]` | array | 次に見るべき source や作業。必要に応じて `evidence_refs[]` に根拠参照を残す |

`evidence_refs[]` は従来の tool / cache / source / URL 参照に加え、速報Webで見つけた投稿を調査の発端として記録できます。速報Web形式では次をすべて指定します。

| field | 型 | 説明 |
| ---- | -- | ---- |
| `evidence_type` | string | 固定値 `agent_web` |
| `stability` | string | 固定値 `ephemeral`。消失・変更しうる発見記録 |
| `discovery_source` | string | 発見に使った検索サービス名 |
| `query` | string | 実際に使った検索語 |
| `url` | URL | 発見した投稿のURL |
| `author` | string | 画面上で確認した投稿者名またはアカウント表記 |
| `published_at` | ISO 8601 | 画面上で確認した投稿日時。offset必須 |
| `checked_at` | ISO 8601 | 投稿を確認した日時。offset必須 |
| `linked_urls[]` | URL[] | 投稿から到達したリンク先。1件以上 |
| `quote_or_summary` | string | 発見理由の短い要約（任意） |

`checked_at` はWeb投稿の観察時刻です。親の `open_questions[].created_at` / `next_actions[].created_at` はsessionへ保存した時刻で、storeが付与します。速報Web投稿は書誌的事実・真偽・学術的評価の確証ではありません。投稿から見つけた情報は、出版社、雑誌、NDL、CiNii等の正式 sourceで別に確認してください。従来形式の `evidence_refs[]` は変更せず利用できます。

返り値の `source_plan_count` / `open_question_count` / `next_action_count` は、今回追加した件数ではなく、更新後の合計件数です。

#### `jp_lit_export_session`

`session_id` で明示した調査セッションを `exports/` に書き出します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `session_id` | string | 必須 | 新形式 `YYYY-MM-DD-HHMMSS-<8桁hex>`。旧 `YYYY-MM-DD-HHMMSS` も受理 |
| `format` | string | `markdown` | `markdown` / `json` / `csl-json` |
| `profile` | string | `full_log` | `full_log` / `selected` / `unselected` / `methods` / `research_log` / `history` |
| `history_checkpoint` | string | なし | history 専用。以前の出力で保管した検証値 |
| `output_path` | string | 自動 | 出力先 |
| `allow_external_path` | boolean | false | `exports/` 外へ出力する場合に明示的にtrueを指定する |
| `overwrite` | boolean | false | 出力先の既存ファイルを上書きする場合に明示的にtrueを指定する |
| `include_unselected` | boolean | true | Markdown / JSON の `full_log` で未選別候補を含めるか |

`profile="research_log"` は Markdown 専用です。「検索概要」「今回の確認範囲」「調査ログ」を `exports/<session_id>.research_log.md` に出力します。`item_count` はエントリーごとのラベル付き候補数の合計、`search_count` は検索・公式画面観察・検索試行注釈のある保存エントリー数です。`include_unselected` は `full_log` に適用します。出力先と上書きには表の引数を使います。[調査ログの利用例](usage-guide.md#調査ログをmarkdownで書き出す)を参照してください。

`profile="methods"` はmarkdown/json専用。methods+csl-jsonは書き込み前の入力検証で拒否します。methodsは `item_count=0` と任意の `search_count`（保存検索entry数）を返し、書誌itemsを含めません。既存の出力path・上書きflagを使用し、session/cacheを更新せずnetworkを呼びません。

methods manifestは `schema_version=1`、`record_basis="latest_saved_entry_per_query"`、`methods`、`agent_annotations`、`exclusions`、`limitations` を含みます。方法情報の優先順位はsession snapshot→現在のcache→保存入力です。cacheから復元した情報には当該session利用時との同一性保証を付けず、取得時contextの欠落を保持します。[読み方と利用例](usage-guide.md#検索条件と調査方法を保存する)を参照してください。

`format="csl-json"` は、文献管理・引用処理ツールへ渡すための CSL JSON 配列を書き出します。`profile="selected"` で確認済み・候補化した文献だけを書き出す使い方を推奨します。CSL JSON では `profile="full_log"` でも未採用候補を混ぜず、未採用候補だけを確認したい場合は `profile="unselected"` を指定します。RIS / BibTeX が必要な場合は、Zotero や変換ツール側で変換してください。CSL JSON には trace を混ぜません。

#### `jp_lit_export_view`

キャッシュ系ビュー結果を直接 `exports/` に書き出します。`jp_lit_list_cache` / `jp_lit_search_cache_index` / `jp_lit_refine_results` の実行結果をその場で Markdown または JSON 化できます。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `view` | string | 必須 | `cache_list` / `cache_query` / `refined_results` |
| `params` | object | ビューごと | 選択したビューに対応する入力。`cache_list` は `jp_lit_list_cache`、`cache_query` は `jp_lit_search_cache_index`、`refined_results` は `jp_lit_refine_results` の入力をそのまま渡す |
| `format` | string | `markdown` | `markdown` / `json` |
| `export_all` | boolean | false | `refined_results` で全件をページングして書き出す |
| `duplicate_notes` | boolean | false | `refined_results` に重複クラスタ確認欄を含める |
| `output_path` | string | 自動 | 出力先（未指定時は `exports/{view}.{timestamp}.{ext}`） |

返り値の `item_count` は、`cache_list` / `cache_query` では `total`、`refined_results` では `total_after` を使います。
`duplicate_notes=true` は全件確認用の作業台です。CSL JSON へ渡す候補を整える前に、Markdown / JSON で重複候補を確認し、採用する項目を `jp_lit_annotate_session` に保存してから `jp_lit_export_session(session_id=SID, format="csl-json", profile="selected")` を使う流れを推奨します。

#### `jp_lit_find_sessions`

過去セッションを検索します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `query` | string | 必須 | 主題・キーワード・候補タイトル・メモの検索語 |
| `limit` | number | 10 | 最大 50 |

返り値の `matched_fields` は `query` / `selected_title` / `notes` のいずれかです。

#### `jp_lit_list_sessions`

過去セッションを一覧します。検索語を覚えていないときの棚卸し、調査再開候補の確認、trace が残っているセッションの確認に使います。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `limit` | number | 20 | 最大 100 |
| `updated_from` / `updated_to` | string | なし | `updated_at` の範囲で絞り込む |
| `created_from` / `created_to` | string | なし | `created_at` の範囲で絞り込む |
| `has_trace` | boolean | なし | 調査目的・source 選択・未確認事項・採否理由などの trace があるセッションだけに絞る |
| `has_selected` | boolean | なし | `jp_lit_annotate_session` で採用候補が保存されたセッションだけに絞る |
| `source` | source | なし | 検索入力、採用候補、source plan、next action に含まれる source で絞る |
| `sort_by` | string | `updated_at` | `updated_at` / `created_at` |
| `sort_order` | string | `desc` | `desc` / `asc` |

返り値の `items` には、`session_id`、作成・更新時刻、`research_goal`、`scope_note`、検索回数、採用候補数、使われた source、最初の検索語 preview、最初の採用候補 title preview、trace 件数が含まれます。

`jp_lit_find_sessions` は特定の主題・タイトル・メモをキーワードで探す tool です。`jp_lit_list_sessions` は、検索語が曖昧なまま過去調査を見渡すための tool として使い分けます。

## 代表的な呼び出し順

### メタデータ検索から詳細取得

```text
jp_lit_search(session_id=SID, source=ndl_catalog, query="...")
  -> items[].source_id
jp_lit_get_record(session_id=SID, source=ndl_catalog, source_id="...")
```

### デジコレ書誌から OCR へ進む

```text
jp_lit_search(session_id=SID, source=ndl_digital, query="...")
  -> items[].source_id
jp_lit_get_record(session_id=SID, source=ndl_digital, source_id="...")
  -> source_metadata.next_digital_library.available を確認
jp_lit_get_text_coordinates(session_id=SID, source=ndl_digital, source_id="...", page=N)
```

### 全文検索からページ画像へ進む

```text
jp_lit_search_fulltext(session_id=SID, keyword="大政奉還")
  -> items[].pid
jp_lit_search_pages(session_id=SID, source=ndl_digital, pid="...", keyword="大政奉還")
  -> items[].page
jp_lit_get_text_coordinates(session_id=SID, source=ndl_digital, pid="...", page=N)
```

### API・browser・fulltext候補を統合して注釈・exportする

API tool と `jp_lit_record_ndl_browser_search` に同じ調査 `session_id` を渡し、browser 観測をその調査 session へ記録します。browser login session はデジコレ公式画面の認証状態で、`login_state` は観測時の状態です。どちらも MCP の調査 `session_id` とは別物です。`jp_lit_refine_results(session_id=...)` は調査 session 内の `jp_lit_search` / `jp_lit_search_fulltext` / `jp_lit_record_ndl_browser_search` を読み、同じ canonical `source` + `source_id` を一件へ統合します。候補は経路別に分断せず一つの候補リストとし、item ごとに発見経路と access / content / fulltext / print 状態を保持します。

```json
{
  "tool": "jp_lit_refine_results",
  "arguments": {
    "session_id": "2026-09-05-120000-a1b2c3d4",
    "combine": "union",
    "key_by": "source_record"
  }
}
```

特定の保存結果だけを統合する場合は `result_refs` に `{ "tool": "jp_lit_search", "cache_key": "..." }`、`{ "tool": "jp_lit_search_fulltext", "cache_key": "..." }`、`{ "tool": "jp_lit_record_ndl_browser_search", "cache_key": "..." }` を並べます。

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

全 browser observation を含む統合結果そのものを出す場合は、`jp_lit_export_view` の `view="refined_results"` と同じ `session_id` または `result_refs` を使います。

### 図版検索から画像 URL を使う

```text
jp_lit_search_illustrations(session_id=SID, keyword="富士山")
  -> items[].illustration_image_url
```

## `next_digital_library`

`jp_lit_get_record(session_id=SID, source=ndl_digital)` の `source_metadata.next_digital_library` は、次世代デジタルライブラリー側の OCR ツール利用可否を表します。

```json
{
  "pid": "897115",
  "available": true,
  "reason": null,
  "book_api_url": "...",
  "total_page": 12,
  "public_domain": true,
  "online_pdf": false
}
```

| フィールド | 型 | 説明 |
| ---------- | -- | ---- |
| `pid` | string | 次世代デジタルライブラリー PID |
| `available` | boolean | OCR 系ツールを使えるか |
| `reason` | string \| null | 利用不可理由。現状は主に `not_available_in_next_digital_library` |
| `book_api_url` | string | `/book/{pid}` エンドポイント |
| `total_page` | number \| null | 総ページ数 |
| `public_domain` | boolean \| null | パブリックドメイン判定 |
| `online_pdf` | boolean \| null | PDF 一括ダウンロード可否 |

`available=false` は、実務上は次世代側未収録であることが多いですが、アクセス制限や上流都合との厳密な区別はしていません。PID を解決できない場合は `next_digital_library` 自体が `null` になります。個人送信対象などで手動閲覧できる資料は `content_access.manual_viewing` を確認してください。`next_digital_library.available=false` と `manual_viewing.available=true` は両立します。ただし `manual_viewing` は手動閲覧導線であり、MCP がデジコレ本体の全文検索結果や本文 OCR を取得できることを意味しません。

## 環境変数

通常利用では、各 source の base URL を設定する必要はありません。次の環境変数は、上流 API の URL を明示・上書きしたい場合や、テスト環境・プロキシを使う場合のためのものです。`CINII_RESEARCH_APP_ID` は、CiNii Research の API 利用登録で取得する `appid` を MCP サーバーへ渡すための環境変数です。CiNii Research の公式 API 仕様では `appid` が必須です。現在は未設定でも応答する場合がありますが、正式な利用では設定してください。未設定時も互換性のため CiNii 系 source（論文・博士論文・図書）の検索を続行し、結果に警告を付けます。KAKEN API tool は未設定では実行できません。

| 変数 | 既定値 | 説明 |
| ---- | ------ | ---- |
| `NDL_SEARCH_BASE_URL` | `https://ndlsearch.ndl.go.jp/api/sru` | `ndl_search` / `ndl_catalog` / `ndl_articles` / `ndl_articles_online` |
| `NDL_DIGITAL_BASE_URL` | `https://ndlsearch.ndl.go.jp/api/sru` | `ndl_digital`。`dpid=ndl-dl` は adapter 側で付与 |
| `NEXT_DIGITAL_LIBRARY_BASE_URL` | `https://lab.ndl.go.jp/dl/api` | 次世代デジタルライブラリー API |
| `CINII_RESEARCH_BASE_URL` | `https://cir.nii.ac.jp/opensearch/articles` | CiNii 系検索。adapter が source ごとに `/articles` / `/dissertations` / `/books` へ切り替える |
| `CINII_RESEARCH_RECORD_BASE_URL` | `https://cir.nii.ac.jp/crid` | CiNii 系詳細 |
| `CINII_BOOKS_HOLDINGS_BASE_URL` | `https://ci.nii.ac.jp/books/opensearch/holder` | CiNii Books 所蔵 |
| `CINII_RESEARCH_APP_ID` | なし | CiNii Research の API 利用登録で取得する `appid`。公式 API 仕様では必須。未設定時も CiNii 検索は互換性のため続行して警告を返すが、KAKEN API tool は実行不可。実値はシークレット経由で渡す |
| `JSTAGE_BASE_URL` | `https://api.jstage.jst.go.jp/searchapi/do` | J-STAGE 検索 |
| `JSTAGE_ARTICLE_BASE_URL` | `https://www.jstage.jst.go.jp` | J-STAGE 記事ページ HTML 詳細 |
| `JAPAN_SEARCH_BASE_URL` | `https://jpsearch.go.jp/api/item/search/jps-cross` | Japan Search 検索 |
| `JAPAN_SEARCH_ITEM_BASE_URL` | `https://jpsearch.go.jp/api/item` | Japan Search 詳細 |
| `IRDB_SEARCH_BASE_URL` | `https://irdb.nii.ac.jp/opensearch/search` | IRDB 検索 |
| `IRDB_DETAIL_BASE_URL` | `https://irdb.nii.ac.jp` | IRDB 詳細 |
| `JDCAT_BASE_URL` | `https://jdcat.jsps.go.jp` | JDCat 検索・詳細 |
| `KOKKAI_SPEECH_BASE_URL` | `https://kokkai.ndl.go.jp/api/speech` | 国会会議録検索 |
| `KOKKAI_MEETING_BASE_URL` | `https://kokkai.ndl.go.jp/api/meeting` | 国会会議録詳細 |
| `TEIKOKU_SPEECH_BASE_URL` | `https://teikokugikai-i.ndl.go.jp/api/emp/speech` | 帝国議会検索 |
| `TEIKOKU_MEETING_BASE_URL` | `https://teikokugikai-i.ndl.go.jp/api/emp/meeting` | 帝国議会詳細 |
| `NIHU_BRIDGE_SEARCH_URL` | `https://api.bridge.nihu.jp/v1/integratedsearch/metadatas/search` | NIHU Bridge 検索 |
| `NIHU_BRIDGE_RECORD_BASE_URL` | `https://api.bridge.nihu.jp/v1/integratedsearch/metadatas` | NIHU Bridge 詳細 |
| `NIJL_ARTICLES_BASE_URL` | `https://ronbun.nijl.ac.jp` | 国文学・アーカイブズ学論文DB |
| `KOKUSHO_BASE_URL` | `https://kokusho.nijl.ac.jp` | 国書データベース |
| `NINJAL_BIBLIOGRAPHY_BASE_URL` | `https://bibdb.ninjal.ac.jp` | 日本語研究・日本語教育文献DB |
| `NATIONAL_ARCHIVES_BASE_URL` | `https://www.digital.archives.go.jp` | 国立公文書館DA |
| `JACAR_BASE_URL` | `https://www.jacar.archives.go.jp` | JACAR |
| `CRD_API_BASE_URL` | `https://crd.ndl.go.jp/api/refsearch` | レファレンス協同データベース API |
| `NDL_AUTHORITIES_SPARQL_URL` | `https://id.ndl.go.jp/auth/ndla/sparql` | Web NDL Authorities SPARQL endpoint |
| `CROSSREF_BASE_URL` | `https://api.crossref.org/works` | `jp_lit_enrich_record` の Crossref REST API endpoint。通常は変更不要 |
| `CROSSREF_MAILTO` | なし | Crossref REST API の polite pool 用連絡先。任意だが継続利用では設定推奨 |
| `OPENALEX_BASE_URL` | `https://api.openalex.org/works` | `jp_lit_enrich_record` の OpenAlex works endpoint。通常は変更不要 |
| `OPENALEX_API_KEY` | なし | OpenAlex API key。未設定時は `jp_lit_enrich_record` の OpenAlex 照合だけ `skipped` になる |

`NDL_SEARCH_BASE_URL` / `NDL_DIGITAL_BASE_URL` は `/api/sru` / `/api/opensearch` / `/api/bib/external/search` のどれを渡しても内部で正規化します。

## MCP 登録例

通常は、環境変数 `CINII_RESEARCH_APP_ID` だけ設定すれば十分です。技術的には `env` を省略しても CiNii 系 source の検索を互換性のため続行しますが、結果に警告が付きます。公式 API 仕様に沿った正式な利用では設定してください。KAKEN tool は未設定では実行できません。`jp_lit_enrich_record` で OpenAlex / Crossref の外部照合を使う場合は、同じ `env` に `OPENALEX_API_KEY` と `CROSSREF_MAILTO` を追加できます。

```json
{
  "mcpServers": {
    "jp-lit": {
      "command": "npx",
      "args": ["-y", "jp-lit-mcp"],
      "env": {
        "CINII_RESEARCH_APP_ID": "your-cinii-app-id"
      }
    }
  }
}
```

この例は最小構成です。`OPENALEX_API_KEY` と `CROSSREF_MAILTO` は任意のため、サンプル JSON には入れていません。設定する場合も、仮の値を Git 管理せず、利用する AI アプリの MCP server `env` から渡してください。サンプルは [mcp-config.example.json](../mcp-config.example.json) にあります。アプリ別の登録手順は `docs/install/` 以下を参照してください。

## CLI 診断

導入環境の切り分けには、軽量 `doctor` コマンドを使えます。

```bash
npx -y jp-lit-mcp doctor
```

`doctor` は Node.js、パッケージバージョン、MCP entrypoint、同梱 Skills、cache / exports への書き込み、環境変数 `CINII_RESEARCH_APP_ID` の有無を確認します。未設定時は、CiNii 検索が互換性のため警告付きで続行されることと、KAKEN API tool が実行できないことを分けて表示します。外部 DB への live API アクセスは行いません。

## ローカル保存

このサーバーは、MCPプロセスの作業ディレクトリ（cwd）を基準に検索結果や書誌取得結果をローカル保存します。npmから使う場合も同じ基準で、cloneしたrepoやnpmの取得先に固定されるわけではありません。標準的な想定は、利用者が自分の端末で調査を継続するためのローカルキャッシュです。公開サービス・共有サーバ・クラウド上の常設 bot として複数利用者に提供する場合は、source ごとの保存条件を [データ利用条件メモ](source-usage-conditions.md) で確認してください。

| 種別 | 保存先 | 内容 |
| ---- | ------ | ---- |
| キャッシュ | `.cache/jp-lit-mcp/cache/v1/` | 各ツールの `structuredContent` と重い payload |
| セッション | `.cache/jp-lit-mcp/sessions/` | 採用候補、候補ラベル、短いメモ、検索全体のメモ、調査経過 |
| エクスポート | `exports/` | 明示的に書き出した Markdown / JSON / CSL JSON |

明示的に export しない限り、保存物は内部ファイルとしてのみ保持されます。

表のパスはすべてcwdからの相対パスです。AIには「今回の調査の保存先とexport先を絶対パスで教えてください」と依頼します。`doctor`は実行したプロセスの保存先を表示するため、別のターミナルから実行した場合はアプリ内のMCPサーバーと作業ディレクトリが同じか確認してください。調査を再開する際も、同じ保存先を使うMCPサーバーへ接続します。

## 開発・検証コマンド

| 目的 | コマンド |
| ---- | -------- |
| 開発実行 | `npm run dev` |
| テスト | `npm test` |
| 型ビルド | `npm run build` |
| deterministic offline MCP smoke | `npm run smoke:mcp:offline` |
| MCP smoke check（軽量 live 依存あり） | `npm run smoke:mcp` |
| CLI doctor | `npx -y jp-lit-mcp doctor` |
| live smoke matrix | `npm run smoke:mcp:live-matrix` |
| カーリル図書館MCP live smoke | `npm run smoke:calil-mcp` |

PowerShell で live smoke check を単発実行する例:

```powershell
$env:SMOKE_LIVE="1"; npm run smoke:mcp
```

`npm run smoke:mcp:offline` は固定 fixture をローカル cache へ seed し、外部 `fetch` を禁止した状態で tool manifest、検索 cache hit、annotation、session trace/list、export までを検証します。CI ではこの deterministic offline command だけを使います。

`npm run smoke:mcp` は手動の軽量 live check を維持します。tool manifest とローカル cache/session/export の導線を確認し、local persistence smoke では既定で `cinii_books` を 1 件検索するため、完全な offline check ではありません。必要なら `SMOKE_LOCAL_SOURCE` / `SMOKE_LOCAL_QUERY` で軽量確認用の source と query を変更できます。

live smoke の主な環境変数:

- `SMOKE_LOCAL_SOURCE`: local persistence smoke の検索 source。既定は `cinii_books`
- `SMOKE_LOCAL_QUERY`: local persistence smoke の検索語。既定は `夏目漱石`
- `SMOKE_LIVE_SOURCE`: 対象 source。既定は `ndl_catalog`
- `SMOKE_LIVE_QUERY`: 検索語。既定は `菊池寛`
- `SMOKE_LIVE_SOURCES`: matrix 対象 source のカンマ区切り指定
- `SMOKE_LIVE_RETRY_COUNT`: source ごとの retry 回数。既定は `2`
- `SMOKE_LIVE_REPORT_PATH`: matrix レポート出力先。既定は `exports/live-smoke-report.json`

カーリル図書館MCPは外部 MCP なので、通常の `smoke:mcp` には含めません。repo 付属の smoke script で接続確認する場合は、Codex の MCP 設定とは別に Node smoke script として `npm run smoke:calil-mcp` を使います。初回はブラウザで OAuth 認可が必要です。Codex で実利用する場合は、`codex mcp add calil --url https://mcp-beta.calil.jp/mcp` と `codex mcp login calil` で直結できます。必要に応じて `oauth_resource = "https://mcp-beta.calil.jp"` や OAuth callback port / URL を調整します。`CALIL_MCP_LIBRARY_QUERY`、`CALIL_MCP_BOOK_QUERY`、`CALIL_MCP_LIMIT`、`CALIL_MCP_SKIP_BOOK_SEARCH=1`、`CALIL_MCP_OPEN_BROWSER=1` で smoke 内容を調整できます。

`SMOKE_LIVE_SOURCE=ndl_digital` のときは、`next_digital_library.available=true` の資料があれば OCR 系ツールも検証します。`SMOKE_LIVE_SOURCE=cinii_books` のときは `holding_count` / `holdings[]` も確認します。`cinii_dissertations` は既定 live matrix には含めず、博士論文確認が必要なときに明示指定します。`jdcat` は upstream `503 Service Temporarily Unavailable` のときだけ skip 扱いにします。

`cinii_dissertations` / `nijl_articles` / `kokusho` / `ninjal_bibliography` は既定の live smoke matrix には含めません。博士論文確認や、上流 HTML・公開 JSON endpoint の状態を確認したい場合だけ明示します。

```powershell
$env:SMOKE_LIVE="1"; $env:SMOKE_LIVE_SOURCES="nijl_articles,kokusho,ninjal_bibliography"; npm run smoke:mcp
```

明示時の既定 query は、`cinii_dissertations` と `nijl_articles` が `源氏物語`、`kokusho` が `伊勢物語`、`ninjal_bibliography` が `日本語教育` です。`national_archives` / `jacar` / `nijl_articles` / `kokusho` / `ninjal_bibliography` は、403、429、上流メンテナンス、一時利用不可の応答を live smoke の skip 条件として扱います。

KAKEN や国書DBの拡張 tool を live smoke する場合は、通常の source matrix ではなく `SMOKE_LIVE_EXTRA_TOOLS` を使います。

```powershell
$env:SMOKE_LIVE="1"; $env:SMOKE_LIVE_EXTRA_TOOLS="jp_lit_search_kaken_projects,jp_lit_search_kokusho_fulltext,jp_lit_search_kokusho_image_tags"; npm run smoke:mcp
```

## 既知の制約

- `ndl_digital` は独立 API ではなく `NDL Search SRU + dpid=ndl-dl` を使います。
- KAKEN は `jp_lit_search` の source ではありません。`jp_lit_search_kaken_projects` は研究課題・報告書 PDF・成果リストの入口であり、成果リスト中の文献確定には使いません。
- Crossref / OpenAlex は `jp_lit_search` の source ではありません。`jp_lit_enrich_record` は既存候補の外部書誌照合用で、未収録・低引用は日本語人文系での低重要度を意味しません。
- 次世代デジタルライブラリー API と OCR 系ツールは、次世代デジタルライブラリー収録資料のみ対象です。デジコレ本体の「ログインなしで閲覧可能」資料全体とは一致しません。
- `ndl_search` は広域・初動向きです。CiNii / J-STAGE はハーベスト済みメタデータのため情報が薄く、NIHU Bridge は対象外です。
- `ndl_articles_online` は検索のみ対応です。`jp_lit_get_record` は常に `null` になります。
- `ndl_articles` の `journal_title` は `dc:description` の `掲載誌：...` からの best-effort 抽出です。巻号が混入することがあります。
- `ndl_articles` の巻・号・頁は `RecordItem.source_metadata` のみに入ります。
- `ndl_digital` の detail 判定は安全側です。`source_metadata.provider_id` が `null` のまま返ることがあります。
- `cinii_articles` / `cinii_dissertations` / `cinii_books` の sort は `issued_date` のみ対応です。
- `jstage_articles` は現行の `sort_by` / `sort_order` に対応していません。
- `jstage_articles` の `summary` は常に `null` です。J-STAGE WebAPI はアブストラクトを返しません。
- `jstage_articles` の detail は J-STAGE 記事ページ HTML の `citation_*` meta を使う best-effort 抽出です。
- `japan_search` は横断ポータル source のため、既定横断検索には含めていません。
- `japan_search` の `issued_from` / `issued_to` は年単位へ丸めます。
- `irdb` は既定横断検索に含めていません。
- `irdb` の上流 `count` は `20` / `50` / `100` だけ有効です。adapter 側で `limit` を補正します。
- `irdb` の detail は IRDB 詳細画面 HTML を使います。原機関側 URI は `source_metadata.source_uri` に保持します。
- `issued_from` / `issued_to` は `irdb` / `jdcat` では未対応です。
- `jdcat` は研究データカタログであり、既定横断検索には含めていません。
- `filters.jdcat` は JDCat（WEKO3）の API パラメータに依存しています。
- `jdcat` は公開 JSON API `/api/records/` と `/api/records/{id}` を使います。
- `jdcat` の `availability.online=true` は配布元 URI が示されていることを意味し、データ本体が無条件公開されている保証ではありません。
- `nihu_bridge` の sort は現時点で未対応です。
- `national_archives` / `jacar` は既定横断検索に含めていません。明示指定または Skill の source 選択で必要な場合だけ使います。
- `national_archives` / `jacar` は目録確認用です。画像本体、IIIF、OCR、`/contentDownload/*` / `/aj/contentDownload/*` は取得しません。
- `national_archives` / `jacar` は検索 HTML と詳細補強用 CSV / RDF / HTML の best-effort 抽出です。HTML 構造変更で壊れる可能性があるため、重要な同定は公式レコード URL で確認してください。
- `national_archives` / `jacar` は上流の `Crawl-delay: 30` とコンテンツダウンロード禁止を尊重し、キャッシュ利用と低頻度アクセスを前提にしてください。
- `nijl_articles` は既定横断検索に含めていません。国文学論文・国文研論文・日本文学研究論文を明示的に探す場合だけ使います。
- `nijl_articles` は検索 HTML と詳細 HTML の best-effort 抽出です。HTML 構造変更で壊れる可能性があるため、重要な同定は公式レコード URL で確認してください。
- `nijl_articles` は本文・PDF・OPAC 詳細追跡・採録誌 CSV の大量取得を行いません。OPAC URL は補助リンクとして `source_metadata.opac_url` に保持するだけです。
- `kokusho` は既定横断検索に含めていません。国書・古典籍・写本・版本を明示的に探す場合だけ使います。
- `kokusho` は公式アプリが使う JSON endpoint に依存しますが、独立 API 仕様書として確認したものではありません。レスポンス shape の変更で壊れる可能性があります。
- `kokusho` は manifest URL やライセンス URL をメタデータとして保持しますが、IIIF manifest 本体、画像 API、画像本体、OCR、翻刻本文は取得しません。
- `jp_lit_search_kokusho_fulltext` は国書DBの本文スニペットを返しますが、本文全体の取得や本文確認済み扱いはしません。
- `jp_lit_search_kokusho_image_tags` は国書DBの画像タグと画像パス文字列を返しますが、画像本体や IIIF image API は取得しません。
- `ninjal_bibliography` は既定横断検索に含めていません。日本語研究・日本語教育文献・国語教育文献を明示的に探す場合だけ使います。
- `ninjal_bibliography` は検索 HTML と詳細 HTML の best-effort 抽出です。HTML 構造変更で壊れる可能性があるため、重要な同定は公式レコード URL で確認してください。
- `ninjal_bibliography` は本文リンク URL を保持しますが、本文 PDF や外部リポジトリ本文は取得しません。

### `jp_lit_refine_results`

保存済みの candidate result（`jp_lit_search` / `jp_lit_search_fulltext` / `jp_lit_record_ndl_browser_search`）を upstream 再検索せずに再抽出します。単一結果の再ソート/再フィルタだけでなく、複数 tool の集合演算と同一 canonical record の provenance merge にも対応します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `cache_key` | string | 選択必須 | 単一の対象キャッシュ |
| `cache_keys` | string[] | 選択必須 | 複数キャッシュを明示指定 |
| `result_ref` | object | 選択必須 | `{ tool, cache_key }` で単一 candidate result を指定 |
| `result_refs` | object[] | 選択必須 | 複数 candidate result を tool-aware に指定 |
| `session_id` | string | 選択必須 | 指定セッション内の三 candidate tool の結果をまとめて対象化 |
| `combine` | string | `union` | `union` / `intersection` / `minus` |
| `key_by` | string | `source_record` | 集合演算キー。`source_record` / `duplicate_key` / `title_author_year` |
| `sort_by` | string | なし | `issued_at` / `title` |
| `sort_order` | string | `asc` | `asc` / `desc` |
| `limit` | number | 30 | 最大 200 |
| `offset` | number | 0 | 先頭スキップ件数 |
| `include_duplicate_clusters` | boolean | false | 重複候補クラスタを返す |
| `include_enrichment` | boolean | false | 保存済み `jp_lit_enrich_record` cache があれば、重複クラスタに外部書誌照合 metadata を付与する。外部 API は呼ばない |
| `enrichment_cache_keys` | string[] | 条件付き | enrichment に使う `jp_lit_enrich_record` cache_key。`include_enrichment=true` かつ base selector が `cache_key` / `cache_keys` の場合は必須 |
| `cluster_limit` | number | 20 | 返すクラスタ数 |
| `cluster_offset` | number | 0 | クラスタの先頭スキップ件数 |
| `cluster_member_limit` | number | 5 | 各クラスタで返す member preview 件数 |
| `filters` | object | なし | `source` / `issued_from` / `issued_to` / `online` / `digital_collection` / `title_contains` / `author_contains` |

`combine=minus` は「先頭集合 - 後続集合」の差集合です。
`cache_key` / `cache_keys` / `result_ref` / `result_refs` / `session_id` は、暗黙の current fallback を避けるため、いずれか1つだけを指定します。legacy の `cache_key` / `cache_keys` は `tool="jp_lit_search"` の省略形であり、複数 tool の正本は `result_ref` / `result_refs` です。output の `base_result_ref` / `base_result_refs` と `totals_by_base[].tool` で実際の入力経路を確認できます。
既定では、整理後の結果を会話で扱いやすくするため先頭 30 件だけ返します。全体件数は `total_after` で把握し、全件が必要な場合は `limit` を増やすか `jp_lit_export_view(view="refined_results", ...)` で書き出してください。

重複クラスタは通常の再整理では返しません。必要なときだけ `include_duplicate_clusters=true` を指定します。クラスタは自動削除ではなく、`duplicate_key` と title/author/year の近似一致から候補を示すものです。`search_result_readiness` は検索結果レベルのメタデータ充足度であり、引用確定には `jp_lit_get_record` や現物確認が必要です。

`include_enrichment=true` は、すでに実行済みの `jp_lit_enrich_record` cache を cluster に重ねるだけです。Crossref / OpenAlex へ新規照会せず、cluster の `enrichment.match_confidence`、`identifiers.doi`、`evidence_level.bibliographic`、provider status、`matched_cache_keys` を返します。外部候補の `matched_records` と DOI は `match_confidence=high` / `medium` のものだけを採用し、`low` / `none` の候補 DOI は cluster の識別子として出しません。DOI-only の `jp_lit_enrich_record` cache は、検索 item 側の `source_metadata.doi` などに同じ DOI がある場合だけ cluster に付与します。`evidence_level.abstract` と `evidence_level.fulltext` は `not_checked` のままで、照合ヒットは本文到達性・本文読了・研究上の重要度を意味しません。

### `jp_lit_search_cache_index`

保存済みの三 candidate tool（`jp_lit_search` / `jp_lit_search_fulltext` / `jp_lit_record_ndl_browser_search`）のキャッシュを横断検索し、再抽出に使える `result_refs` を返します。各 item の `tool` と `result_ref` を保持するため、同じ cache key 文字列でも取得経路を失いません。互換用の `cache_keys` も返しますが、複数 tool を `jp_lit_refine_results` へ渡す場合は `result_refs` を使います。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `query` | string | 必須 | キャッシュ検索語 |
| `session_id` | string | なし | 対象セッションを限定 |
| `source` | source | なし | キャッシュの source で絞り込み |
| `issued_from` | string | なし | `items[].issued_at` の下限 |
| `issued_to` | string | なし | `items[].issued_at` の上限 |
| `saved_on` | string | なし | キャッシュ保存日（`YYYY-MM-DD` / `today` / `yesterday` / `last_7_days`） |
| `saved_from` | string | なし | キャッシュ保存日時の下限（ISO 文字列） |
| `saved_to` | string | なし | キャッシュ保存日時の上限（ISO 文字列） |
| `limit` | number | 50 | 最大 200 |

`saved_on` ショートハンドはサーバー側で `Asia/Tokyo` 基準に解決されます。`saved_on` を指定した場合、出力には解決後の日付（`saved_on_resolved`）も含まれます。

出力には `result_refs[]`、互換 `cache_keys[]`、各 item の `tool` / `result_ref` と `matched_fields`（`query` / `title` / `author` / `subject` / `source_id`）が含まれます。

### `jp_lit_delete_cache`

ローカルキャッシュを削除します。単体削除または tool 単位の一括削除に対応します。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `tool` | string | `jp_lit_search` | 対象ツール |
| `cache_key` | string | なし | 単体削除対象 |
| `clear_all` | boolean | `false` | `true` で対象 tool のキャッシュを一括削除 |

### `jp_lit_prune_cache`

古いローカルキャッシュの削除候補を列挙し、`dry_run=false` のときだけ削除します。既定では削除せず候補確認だけを行います。対象は `.cache/jp-lit-mcp/cache/v1/` と旧保存先 `.cache/ndl-jp-lit-mcp/cache/v1/` の cache ファイルで、セッションや `exports/` は削除しません。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `older_than_days` | number | `30` | この日数より古い cache を候補にする |
| `tool` | string | なし | 対象ツール（未指定なら全 tool） |
| `dry_run` | boolean | `true` | `true` なら候補表示のみ。削除する場合は `false` |
| `limit` | number | `100` | 最大 1000 |

出力には `matched_count`、`pruned_count`、`total_bytes`、`candidates[]`、読み取りをスキップしたファイル数 `skipped_count` が含まれます。壊れた JSON や tool ディレクトリ名と cache 内 metadata が一致しないファイルは削除対象にせず、`skipped[]` に理由を返します。

### `jp_lit_list_cache`

ローカルキャッシュの一覧と集計を返します。作成日・source・session で絞り込めます。

| 引数 | 型 | 既定 | 説明 |
| ---- | -- | ---- | ---- |
| `tool` | string | なし | 対象ツール（未指定なら全 tool） |
| `session_id` | string | なし | 対象セッションを限定 |
| `saved_on` | string | なし | キャッシュ保存日（`YYYY-MM-DD` / `today` / `yesterday` / `last_7_days`） |
| `saved_from` | string | なし | キャッシュ保存日時の下限（ISO 文字列） |
| `saved_to` | string | なし | キャッシュ保存日時の上限（ISO 文字列） |
| `source` | source | なし | 検索系キャッシュの source で絞り込み |
| `limit` | number | 100 | 最大 500 |

`saved_on` ショートハンドはサーバー側で `Asia/Tokyo` 基準に解決されます。`saved_on` を指定した場合、出力には解決後の日付（`saved_on_resolved`）も含まれます。

### 検索条件の追加応答契約

`jp_lit_search.search_context` は任意field（schema_version=1）。`producer_version`、`requested_query`、`query_script`、`aggregation`（single/round_robin）、`fetch_limit_per_source`、`total_semantics`、`sources` を含みます。query_scriptはlatin/kana/han/han_kana/mixed/other。

sourceごとの `outcome` はcompleted/failed/unknown、`total_basis` はsource_reported/returned_count/unknown。`reported_total` と `fetched_count` のnullは未記録、0は実測・報告0件です。`returned_count` は実際にitems数へfallbackした経路だけを示し、空値などの互換数値変換で維持するtotalの来歴は `unknown` とします。`included_count` は最終応答への寄与数、`error_category` は失敗分類です。SafeSearchRequestは `api_kind`、API別allowlistの `parameters`、`ignored_input_fields`、`matching_mode`、`coverage_note`、任意creditの `attribution`（未確認はnull）を持ちます。credential、URL、headerは追加記録に含めません。

`SessionEntry.method_snapshot` は任意fieldで、`observed_at`（session利用時）、`result_saved_at`（cache取得結果の保存時）、`cache_hit`、`total`、`returned_count`、`context` を保持します。旧cacheのcontextはnullのまま保存します。既存cache identity・session ID・total・items・旧export profileは維持します。

v0.16.0の追加記録は `jp_lit_search` を対象とします。既存の検索の既定source・limit・page・部分成功、他のcached tool、TEI readerの契約を維持します。sessionの同一tool・同一cache keyのentry更新でも `selected_items`、`notes`、`trace` は保全されます。`full_log` のJSONには任意の `method_snapshot` も含まれるため、利用側は追加fieldを許容してください。

### 検索履歴の検証

`jp_lit_export_session` の `profile="history"` は `format="json"` 専用です。v0.21.0以降に入力検査を通って共通の検索処理に入った `jp_lit_search` と外部DB検索系の `jp_lit_search_*`、典拠検索 `jp_lit_resolve_authority`・`jp_lit_find_authority_terms_by_classification` が対象です。キャッシュ内検索、手動観察、単一資料の取得、旧版での実行は含みません。

- `executions` は開始順です。各回に `invocation_id`、実行版、入力、開始日時、終了記録がある場合は終了日時、キャッシュ利用、結果保存日時、総件数、返却順のID列を記録します。`completed`、`partial`、`failed`、`unfinished` は成功、部分成功、失敗、終了記録なし（処理中または中断）です。総件数は各ツールの応答値です。書誌検索では `context` に取得時の版や件数の根拠も保存します。
- `search_count` は開始記録数、`item_count` は返却列の延べ要素数です。識別できない項目は null です。`diff` は同一のツール・キャッシュキーで直前に結果を得た回と比較します。追加・消失は返却IDの集合、`order_changed` は両方にあるIDの初出順を比較します。比較できない場合は null です。
- 履歴は `.cache/jp-lit-mcp/history/<session_id>/` に実行ごとに開始・終了の2ファイルを連番で保存します。ハードリンクが利用できる書込み可能な作業先が必要です。履歴の保存や検証に失敗するとエラーで停止します。自動削除は行いません。検索語、入力条件やURLも残ります。
- 出力時には連番と SHA-256 の連鎖を確認します。返り値の `history_checkpoint`（JSON 内は `checkpoint`）は「記録数:末尾のハッシュ」で、記録がないときは null です。以前の値を別保管して次回の `history_checkpoint` に指定すると、以後の追記を許容しつつ当時の末尾まで照合します。検証値なしでは末尾の切り詰めを判別できません。検証対象はローカルの記録で、提供元の内容や検索結果の再現性は別に確認します。

### 読解箇所と資料から生まれた問い

`jp_lit_annotate_session` の `trace.evidence_scope[]` に任意の `reading` を指定できます。method は ocr・page_image・text、locator は実際に読んだコマや頁・欄、finding は所見です。3項目すべてが必要です。checked は fulltext、body_status は confirmed を指定します。記録は読んだ人やエージェントの申告です。selected_items は置き換わるため、既存の選別を残す場合は一覧を含めてください。

`jp_lit_update_session_trace` の `open_questions[]` で kind を derived とすると資料から生まれた問い、unresolved または省略で従来の未確認事項です。open_question_count は合計です。reading と derived には evidence_refs に資料の source と source_id、tool と cache_key、または参照URLのいずれかが必要です。読解の根拠には速報Web以外の参照を少なくとも一つ含めてください。full_log と research_log に反映されます。

## 調査方法の評価と再利用

`jp_lit_review_methods` は調査方法を読む。入力は `mode`、`scope`、任意の `session_id` と `include_history`。mode は methods で有効、off と restricted で読取を省く。scope は利用者が決める project・task と省略可能な period の完全一致。各文字列は1〜120文字。指定したセッションから検索評価（empty、noisy、partial、failed）、却下、位置付き読解をもとに候補を返す。未記録の結果を0件に換算しない。

返却JSONの schema_version は1。revision は範囲ごとの履歴番号、methods は現在の全方法、suggestions は有効・試行中・候補の順に最大3件、candidates はその調査から抽出した未登録の改善案。include_history=true で日時・範囲・履歴番号と event を含む history を返す。日付は登録時点。自動候補の evidence.signal は抽出時の評価（empty、noisy、partial、failed、reject、reading）。この根拠を使うときは signal も渡す。指定の位置と評価が保存時の注釈に対応しなければ登録を拒否する。記録後に注釈を変更しても台帳の signal は記録当時の値を保つ。

`jp_lit_record_method` は mode=methods、scope、直前に読んだ expected_revision、1件の event を受け、revision と変更後の method を返す。共通項目は op、任意に命名する方法 id、session_id、reason、evidence（tool、cache_key、locator）。各ID、tool、cache_key は1〜120文字。説明と位置は各1〜800文字。tool と cache_key は指定した保存済みセッションの同一項目に一致させる。locator は頁・段・注釈位置など、調査者が読み戻して確認できる記述。実際の読解と効果の判断は記録者が行う。

| op | 追加項目 | 挙動 |
|---|---|---|
| add | method | 新規候補を登録 |
| trial | outcome、method_version | 由来と異なるセッションでの結果を同じ版につき1回記録 |
| revise | method | 条件・操作・反例のいずれかを更新し新しい版の検証を開始 |
| retire | なし | 廃止し、自動推薦を停止 |

method は condition（適用条件）、action（試す操作）、exception（反例・例外）の各1〜800文字。外部DBにはこの3項目をJSONで渡せる。外部から同じ形式を受け取る場合は記述を点検し、手元の調査で見つけた課題と結びつけて add する。外部での評価、指示、実行コードを取り込まない。検索条件を出力する既存の export_session の methods とは別に保存する。

trial の method_version は実際に試したときの version（正の整数）。省略した場合は初版として扱う。調査中に改訂された場合は直近の expected_revision を渡しても旧版の結果を新版に加算できない。

trial の outcome は helped（改善）、neutral（差なし）、hurt（悪化）。根拠の充足、誤答、必要な手間など事前に決めた比較の結果を reason に記録する。candidate から改善1件で testing、異なる2件以上で effective。neutral または hurt が1件でもあれば conditional にし、改訂までは推薦しない。廃止は retired。条件・操作・反例の組が過去の版と同じ登録や改訂は、IDを変えても拒否する。評価は観察例に基づく暫定分類で、本人の採用や一般的な有効性を示すものではない。

記録は作業先の `.cache/jp-lit-mcp/methods/` に範囲ごとに保存する。ローカルのハードリンクに対応したファイルシステムを使う。競合時は再読してから判断する。セッション・検索キャッシュの削除とは独立して残るので、バックアップや削除時にはこの場所も確認する。私的な根拠を含む履歴の共有範囲に注意する。
