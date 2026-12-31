---
name: jp-lit-iiif
description: Use when the user wants IIIF page or region curation, public-domain IIIF PDF export, TEI image links, local kuzushiji OCR, literary OCR to EPUB or Markdown, multimodal reading, or similar-figure alignment and differences with provenance.
metadata:
  short-description: "IIIF資料の比較と出典付き画像読解"
---

# IIIF資料の比較と画像読解

指定された公開コマの PDF 化には、CLI の help に `export_pdf` がある場合に[公開画像のPDF保存](references/workflow.md#公開画像のpdf保存)を使う。ログイン不要の公開範囲と権利表示を事前に確認する。

選んだ資料のページ・矩形をローカル比較画面で記録し、画像と出典を既存AIアプリへ渡す。CLI呼び出し、要求JSON、再開、テキスト併読は[workflow](references/workflow.md)を必要な段階で読む。

通常の依頼例は「選択した2画像を比べ、見える違いと翻刻候補を出典付きで示す」。資料探索が必要なら既存jp-litの検索・詳細からmanifest候補を選ぶ。国書DBは`source_metadata.manifest_url`、Japan Searchは`source_metadata.iiif_url`、NDLの公開PID由来URLは取得まで候補として扱う。

読解は`evidence.json`と実際に開けた画像を入力とする。各観察・翻刻候補・解釈へ`evidence_id`を付け、疑義と`ai_candidate`状態を`analysis.json` / `analysis.md`へ保存する。原テキストは元のまま保持し、候補と校合記録を別に残す。画像未取得の領域はテキスト／metadataの読解範囲を示す。

既存テキストがあれば画像と併読する。細字の疑義が残る場合は必要な範囲を選び直す。TEI画像対応はCLIのhelpに`link_tei`がある0.18.0以降の版で使う。固定XMLの原構造・hash・locatorを保持し、画像への対応と本文校合を別に記録する。詳細はworkflowのTEI連携を読む。

ローカルくずし字OCRはhelpに`run_ocr`がある版で、標準の任意engineにNDL古典籍OCR-Liteを使う。導入済みDockerの古典籍OCR ver.3も追加providerとして選べる。[workflowのOCR連携](references/workflow.md#ローカルくずし字ocr)でproviderの固定、実行、import、失敗時の原出力保全を確認する。OCR原文・修訂候補・校合記録を分け、機械出力から校合済みへ自動昇格させない。engine未導入なら同梱[OCR導入・評価手順](references/ocr.md)を読む。利用者がModalでの公開画像処理を指定した0.22.0では、[Modal A10手順](references/ocr-modal.md)で対象画像hashとengineを固定する。KuroNetは手動補助を使い、貼付候補の評価でもサービス入力画像hashとモデル版の不明状態を保持する。

位置付きOCRから文学作品の段落・詩行・台詞を取り出したり、原画像に戻れるEPUBやMarkdownを作ったりするときは、[文学作品の構造化と出力](references/workflow.md#文学作品の構造化と出力)を使う。

読解結果の確認にはworkspaceを再開し、同じ領域IDの「元の場所へ戻る」を使う。機械読解の完了と原資料との照合を別の状態として報告する。

ローカルOCRと同じ画像を利用中AIアプリで読む場合は、helpに`prepare_reading`／`import_reading`がある版で[AI読解の取込](references/ai-reading.md)を使う。画像のみとOCR併用を区別し、疑義・実見申告・人／AIの確認を出典付き候補へ保持する。

保存済み図版の位置合わせ・差分には、helpに`compare_images`／`import_comparison`がある版で[図版比較](references/image-comparison.md)を使う。図版の矩形を選び、任意のローカルengineで解析する。候補順位・整列成立・図版対応の確認・文字校合を分ける。新しい操作は0.18.0以降の固定版CLIを使う。開発checkoutはbuild後に使う。0.17.0は初版の比較・書き出しまで。
