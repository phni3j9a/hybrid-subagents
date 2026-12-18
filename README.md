# Hybrid Subagents

役割ごとに異なるモデル・プロバイダーを組み合わせて使う専門Agent集です。Pi向けパッケージ **`pi-hybrid-subagents`** と、T3 Code・herdr・herdr-coreで使うプラグイン **`hybrid-subagents`**（下記「T3 Code版」「herdr版」）を提供します。

Pi版は、通常のPiをMainにして、4種類の専門Agentを必要に応じて使い分ける軽量パッケージです。OMPの委任・レビュー方針を参考にし、起動、並列実行、結果回収、セッション継続はパッケージに同梱した **pi-subagents** に任せます。

旧称はHyAgentsです。v0.6.0で、コマンド（`/hyagents` → `/hybrid-subagents`）、Agent名（`hyagents.*` → `hybrid-subagents.*`）、Skill名、バックアップの設定ファイル（`hyagents.json` → `hybrid-subagents.json`）、herdr版のSkill名と環境変数（`HYAGENTS_*` → `HYBRID_SUBAGENTS_*`）を正式名称に統一しました。旧名の設定は読みません。更新時は `subagents.agentOverrides` のキーと設定ファイル名、`backupModels` のキーを手動で新しい名前に書き換え、新しい子Agentを開始してください。Fastの旧独自設定については下記の更新時の注意を参照してください。

## Agent構成

以下は**初期値**です。4役割のモデル・Thinking・Fastモードは `/hybrid-subagents models` で変更できます。Fastモードの初期値は全役割でoffです。

| Agent | PiのモデルID | Thinking | 担当 |
| --- | --- | --- | --- |
| Main | Piで選択中のモデル | 現在の設定 | 対話、計画、委任、統合、最終判断 |
| `hybrid-subagents.worker` | `opencode-go/deepseek-v4.1-flash-fast` | `max` | 実装、修正、周辺調査、局所テスト |
| `hybrid-subagents.scout` | `opencode-go/muse-ember-1.1` | `xhigh` | 対象ファイルが不明な読み取り探索、ログ解析、Web調査 |
| `hybrid-subagents.reviewer` | `openai-codex/gpt-6.3-astra` | `high` | 変更によって導入された具体的な不具合の検出 |
| `hybrid-subagents.designer` | `anthropic/claude-opus-5-5` | `xhigh` | 見た目の判断（デザイン案・モック・見た目の仕様、見た目だけの小さな変更、画面とデザインの見比べ） |

各Agentの実行時間の上限は4時間です（pi-subagentsの初期値は30分）。CI待ちなどの長い作業でも打ち切られにくくするためで、Mainは起動時に上限を指定しません。役割ごとに変える場合は `subagents.agentOverrides` に `timeoutMs`（ミリ秒）を設定します。

初期設定ではWorkerとScoutは `opencode-go`、Reviewerは `openai-codex`、Designerは `anthropic` を使用します。ユーザーが別のPiプロバイダー／モデルを選択できます。`opencode-go` のモデルはPiのモデルカタログ（ライブの `models-store.json` または `models.json`）に含まれている必要があります。下記のバックアップモデルを登録した場合を除き、暗黙の切り替えは行いません。

## インストール

検証対象: **Pi 1.10.0 / pi-subagents 0.90.0（同梱）/ Node.js 22.19以上**。旧 `@mariozechner/*` 世代のPiは対象外です。

Piが未導入なら、先に導入します。

```sh
npm install -g @earendil-works/pi-coding-agent@1.10.0
```

Hybrid SubagentsだけをPiパッケージとして登録してください。pi-subagentsは同梱されているため、別にインストールする必要はありません。

```sh
pi install npm:pi-hybrid-subagents
```

**pi-subagentsを別に登録している場合は外してください。** 両方あるとPiが `Tool "subagent" conflicts with ...` を報告します。`subagents` 配下の設定はそのまま使えます。

```sh
pi remove npm:pi-subagents
```

未公開の最新版を試す場合は、`npm:pi-hybrid-subagents` の代わりに `git:github.com/phni3j9a/hybrid-subagents` を指定します。Hybrid Subagentsだけを更新する場合は `pi update npm:pi-hybrid-subagents`、全パッケージを更新する場合は `pi update --extensions` を使います（`pi update` 単独はPi本体の更新です）。

旧リポジトリ名で導入したGitHub版からnpm版へ切り替える場合は、二重に読み込まれないよう、先に元のソース指定で登録を外してください。保存済み設定は上記のとおり新しい名前へ書き換え、旧独自Fast設定は下記の手順で再設定してください。

```sh
pi remove git:github.com/phni3j9a/HyAgents
pi install npm:pi-hybrid-subagents
```

起動中なら `/reload`、そうでなければ通常どおり `pi` を起動します。**毎回 `/hybrid-subagents` やSkillを呼び出す必要はありません。** 4つのAgentはパッケージのmanifestから発見され、Mainへ委任方針が自動適用されます。

同梱したpi-subagentsの拡張（`subagent` ツール・スラッシュコマンド）、Skill（`pi-subagents`、`council-mode`）、プロンプトは、Hybrid Subagentsのmanifestから読み込まれます。Hybrid Subagentsの設定処理も同じコピーを使うため、実際に動く版と常に一致します。pi-subagentsを新しい版へ更新するには、それを同梱したHybrid Subagentsのリリースを待ち、`pi update npm:pi-hybrid-subagents` してください。

各プロバイダーの認証はPiの通常の方法で設定してください。Hybrid Subagentsは認証情報を管理しません。モデル設定はユーザーが保存操作を行った場合にだけ更新します。

確認用コマンド:

```text
/hybrid-subagents
/subagents-models hybrid-subagents.worker
```

`/hybrid-subagents` は登録モデルと認証設定の準備状況を表示します。APIへの試験リクエストは送らないため、利用権限、期限切れの認証、利用枠の最終確認は実際の子Agent起動時に行われます。モデルが見つからなければPiやモデルカタログを更新してください。

プロジェクト限定で使用する場合は、`pi install` に `--local` を付け、Piの通常のプロジェクト信頼設定に従ってください。

## 普段の使い方

普通に作業を依頼します。

```text
この不具合の原因を調べて修正してください。
この画面をスマホで使いやすくしてください。
この変更をレビューしてください。
```

Mainは自分のコンテキストを節約するため、調査・実装・ログ解析・Web調査を原則として委任し、計画・判断・統合とユーザー対応を受け持ちます。依頼文を書くより早く済む小さな作業は直接処理します。ファイルが不明な読み取り探索・ログ解析・Web調査はScout、調査から編集まで一続きの仕事はWorker、見た目の判断はDesignerへ委任します。Reviewerの起動と再レビューはMainの完全裁量です。

Designerには最も高価なモデルを割り当てる想定のため、UIの作業は次のように分けます。

- 新しい画面・大きな作り直し・新しいプラットフォーム: Designerがモックか見た目の仕様（状態・画面幅・操作を含む）を作り、ユーザーの承認後にWorkerが実装します。
- 既存のデザインの範囲の小さな変更: モックを作らずにWorkerが実装します。見た目だけの小さな選択はDesignerが直接実装してもかまいません。
- 状態・データ・ロジック、アプリやビルドの設定、テストや撮影の仕組み、CI、commit・push・PR、挙動に関するレビュー指摘: Workerが担当します。
- Workerは、デザインで決まっていない見た目の判断を自分で決めずにMainへ返します。
- モックとの一致が重要な場合: Workerがデザインと同じ条件で撮影して並べ（動きは録画）、Designerがビルドやgitを使わずに見比べて差分を返します。目安は2往復までです。
- 動画・LP・試作など、見た目そのものが成果物の場合: Designerが通しで担当し、見た目以外の補助だけをWorkerに回します。
- Designerは依頼文で指示されない限り、commit・push・PR・CIをMainに任せます。

- 並列作業ではファイルの担当と共有インターフェースを先に決めます。
- Worker／Designerは担当範囲の小さなテストを実行できます。
- Worker／Designerは依頼文を担当指示のすべてとして扱い、担当範囲の確認だけのためにMainへ質問しません。
- 全体Build・Lint・Formatter・結合テストは、並列編集の統合後にMainが調整します。
- Reviewerは証拠のある新規不具合だけを報告し、原則として編集しません。
- Planner専用Agent、必須レビュー、合格までの反復、指摘台帳、独自Checkpointはありません。

Pi版のScout／Reviewerは `acceptanceRole: read-only` を指定しています。pi-subagentsの既定の受け入れレベルは `none` になり、Markdownの回答に `acceptance-report` JSONを要求しません。Worker／Designerは非同期・動的実行時に必須レビューが自動で付くのを避けるため、`acceptanceRole` を指定しません。

`read-only` はツール権限を制限しません。Scout／Reviewerの非編集方針はプロンプトによる役割定義です。4つのAgentには独自のツール許可リスト・禁止リストを設定しておらず、Pi／OS／既存Extensionの権限設定はそのまま適用されます。

ScoutのWeb調査には、pi-web-accessなどWebツールを提供するExtensionが別途必要です。pi-subagentsの仕様で、親に導入しただけのExtensionはバックグラウンドの子（初期値）にだけ読み込まれます。フォアグラウンドのScoutで使うには、Agent定義の `extensions` に明示する必要があります。

## モデルとThinkingの選択

```text
/hybrid-subagents models
/hybrid-subagents models worker
/hybrid-subagents models scout
/hybrid-subagents models reviewer
/hybrid-subagents models designer
/hybrid-subagents models reset
```

引数なしの `models` は4役割の現在の設定を表示します（Fast有効時は末尾に `fast`）。役割を選んだ後、**プロバイダー → モデル → Thinking → Fast（legacyの `openai-codex` のみ） → 保存先**の順に選択します。`models worker` などではその役割の設定を直接開きます。途中でEscなどでキャンセルすると保存しません。

- モデル候補はPiで認証設定済みのプロバイダーの登録モデルです。実際の利用権限・利用枠は起動時に確認されます。
- Thinkingには、そのモデルが対応する値だけを表示します。推論非対応モデルは `off` です。
- `User — all projects` はユーザー共通設定、`Project — this project only` はプロジェクト設定へ保存します。未信頼プロジェクトでは後者を表示しません。
- プロジェクト設定が優先されます。ユーザー共通設定を変更してもプロジェクト設定が優先される場合は、その旨と実効値を表示します。
- 保存後、**新しく起動する子Agentから反映**されます。設定変更のたびに `/reload` を実行する必要はありません。ほかのPiプロセスの表示は再読込まで古い場合があります。
- 実行中の子Agentは変更しません。保持セッションの再開はpi-subagents標準の動作に従います。新設定を使うには新しい子Agentを開始してください。
- `reset` は保存先を選んで確認した後、4役割のモデル・Thinkingを上表の初期値に戻し、Fastをoffにします。他の設定は維持します。

### Fastモード

**legacyの `openai-codex` プロバイダーに限り**、Fastモードのon/offを選べます。認証方式ではなく、選択モデルのプロバイダー名で判定します。pi-subagents標準の `fast: true` が子のリクエストに `service_tier`（既定 `"priority"`。pi-subagentsの `fastServiceTier` 設定に従います）を付けます。優先処理の利用可否・速度・利用枠や費用への影響はプロバイダー側の扱いに依存します。

- `openai`（Sign in with ChatGPTを含む）やAnthropicなどではFast選択を表示せず、offとして保存します。認証やモデルをlegacyへ自動変更しません。
- モデル・Thinking・Fastは、pi-subagents標準の `subagents.agentOverrides` にまとめて保存します。独自のリクエスト書き換えや子拡張はありません。
- 保持セッションの設定はpi-subagentsに任せます。新設定を確実に適用するには新しい子Agentを開始してください。

**v0.3.0からv0.4.0へ更新する場合:** 旧 `hyagents.json` の `fast` は読みません。自動移行もしません。Fastが必要なら `/hybrid-subagents models` で `openai-codex` のモデルを選んで再保存してください。既存のネイティブ `fast` 設定はそのまま有効です。旧版で作成した保持セッションにもFastや検証拡張の互換性は保証しないため、更新後は新しい子Agentを開始してください。v0.6.0以降 `hyagents.json` は使わないため、中の `backupModels` を `hybrid-subagents.json` へ移したあとは削除できます。

### バックアップモデル（自動切替）

`/hybrid-subagents backup`（または `/hybrid-subagents backup worker` など）で役割ごとに1つ選択します。`None — no backup` は選んだ保存先から設定を削除します。候補は認証済みモデルで、主モデルと同じモデルは選べません。途中キャンセルでは保存しません。`/hybrid-subagents models reset` はバックアップを消しません。

保存先はHybrid Subagents専用の `~/.pi/agent/hybrid-subagents.json`（ユーザー）／プロジェクトの `.pi/hybrid-subagents.json` です。pi-subagents 0.85以降は `subagents.agentOverrides` の未知フィールドを拒否するため、Piの `settings.json` には書きません。

```json
{ "backupModels": { "hybrid-subagents.worker": "anthropic/claude-opus-5-5:high" } }
```

子Agentがモデルを利用できずに失敗した場合（レート制限・利用枠・過負荷・認証やモデル権限。Pi自身の自動リトライ後）、Mainは確認なしで同じ役割の**新しい子Agent**をバックアップモデルで1回だけ起動します（per-runの `model` 指定と `options: { fast: false }`。バックアップではFastを使いません）。新しい子には元の依頼、失敗した子の結果とtranscriptを渡し、現在のワークスペースを確認して完了済みの手順やpush・PR作成などの外部操作を繰り返さずに続けるよう指示します。会話の途中状態は引き継がれないため、途中で失敗した場合はまれに作業が重複する可能性があります。Mainは切替を報告します。バックアップの連鎖や未登録モデルへの切替はしません。

Mainは毎ターン設定を読み直すため、保存後すぐに反映されます（`/reload` は不要）。ユーザー設定と信頼済みプロジェクト設定のうち、プロジェクトの値が優先されます。プロジェクトで削除するとユーザー設定の値が使われます。切替はMainの委任方針（Skill）に基づく判断で、子Agentのモデル照合（pi-subagents）はバックアップを期待値として通常どおり行われます。主モデルが未認証で子が起動できない場合も対象です。

ユーザー設定は通常 `~/.pi/agent/settings.json`、プロジェクト設定はpi-subagentsが解決するプロジェクトの `.pi/settings.json` です。未信頼プロジェクトの設定は読みません。設定ルートがない場合、プロジェクト保存時に現在のディレクトリへ `.pi` を作成します。パッケージ内のAgent定義を直接編集する必要はありません。

例（Workerだけを変更）:

```json
{
  "subagents": {
    "agentOverrides": {
      "hybrid-subagents.worker": {
        "model": "openai-codex/gpt-6.1-sol:high",
        "thinking": "high",
        "fast": true
      }
    }
  }
}
```

通常はコマンドから3項目をまとめて設定してください。手動設定でも `model` のThinking suffixと `thinking` を一致させます。ヘッドレス実行ではこの設定ファイルを利用してください。選択メニューはTUIと選択ダイアログ対応のRPCクライアントで利用できます。

### 起動時のモデル解決

モデル・Thinking・Fastの解決、per-run override、保持セッションの再開はpi-subagentsに任せます。Hybrid Subagents独自のモデル・Thinking一致検証や起動拒否はありません。Mainのモデル／Thinkingは変更しません。設定画面と `/hybrid-subagents` では引き続き設定・モデル登録・認証の準備状況を診断します。

既存の `subagents.modelScope` や `maxThinking` など、pi-subagents自身の制限は維持されます。Hybrid Subagentsはそれらを自動で緩めません。provider別overrideも標準の優先順位で解決します。Mainへの委任方針ではユーザーの選択を尊重するよう求めますが、これは独自の起動時ガードではありません。

## Reviewerの出力

Pi版・herdr版・T3 Code版のすべてで、JSONスキーマや `structured_output` を使わず、軽量なMarkdown形式で返します。

```markdown
Verdict: correct | incorrect
Summary: 1–3文で判定理由と確認上の制限（あれば）

Findings:
- [P1] 短い命令形のタイトル (`path/to/file.ts:10-18`)
  不具合の内容、発生条件・コードパス、影響と修正の方向性
```

指摘がなければ `Findings: none` を返します。重要度はP0〜P3、行範囲は差分と重なる1始まりの範囲です。

### 指摘の採否と再レビュー

- Mainは `Verdict: incorrect` やP2／P3を一律の修正指示として扱いません。元の依頼・完了条件・実害・修正コスト・回帰リスクを照らし合わせ、P0／P1と、要件に直結し実害のあるP2を優先します。P3、極端なエッジケース、範囲外の変更や横断的な再設計は必要に応じて保留し、残事項と理由を報告します。
- Workerに修正を頼むときはレビュー全文を渡さず、採用した指摘、対象外・保留項目、維持すべき挙動を明示します。
- レビューを行う場合は通常1回で、小さな局所修正はMainの差分確認とテストで終了できます。再レビューは重大な挙動変更の確認やセキュリティ・データ整合性に関わる回帰の懸念など、明確な理由がある場合に対象を絞って行います。未解決の重大な指摘は完了報告で明示します。

## T3 Code版（Antigravity / Claude Code / Codex / OpenCode など）

[T3 Code](https://t3.codes) のオーケストレーション機能（`orchestrator_capabilities` / `delegate_task`）を使い、Antigravity・Claude Code・Codex・OpenCode などをMainにして、T3 Code上で有効な全プロバイダーから役割ごとの専門Agentを使い分けられるモードです。同じ `hybrid-subagents` プラグインが実行環境（T3 Code / herdr / herdr-core）を自動判別します。設計の詳細は [docs/t3-code-plugin-design.md](docs/t3-code-plugin-design.md) を参照してください。

### 必要なもの

- **T3 Code**（`orchestrator_capabilities` と `delegate_task` が利用できる環境）
- Node.js 22.19以上（ヘルパーによる設定解決と役割プロンプト生成に使います）
- 子Agentに割り当てるプロバイダーがT3 Code上で有効・ログイン済みであること

### インストール

| Mainホスト | 手順 |
| --- | --- |
| Antigravity（T3 Code） | リポジトリ内の `plugins/hybrid-subagents/skills/hybrid-subagents` と `plugins/hybrid-subagents/skills/hybrid-subagents-models` を `~/.gemini/config/skills/` へ配置またはシンボリックリンク（T3 CodeのAntigravityプロファイルは `~/.gemini/config/skills` を参照します）。プラグインとして使う場合は `~/.gemini/config/plugins/hybrid-subagents` に配置し、T3 Code側プロファイルに `plugins` が無ければリンクします |
| Claude Code | `/plugin install hybrid-subagents --marketplace phni3j9a/hybrid-subagents`（2.1.275以上）、または `/plugin marketplace add phni3j9a/hybrid-subagents` → `/plugin install hybrid-subagents@hybrid-subagents` |
| Codex | `codex plugin marketplace add phni3j9a/hybrid-subagents` → `codex plugin add hybrid-subagents@hybrid-subagents` |
| OpenCode など（汎用Skill対応ホスト） | `plugins/hybrid-subagents/skills/hybrid-subagents` と `hybrid-subagents-models` をホストのSkillディレクトリ（`.agents/skills/` や `~/.config/opencode/skills/` 等）へ配置またはリンク |

インストール後は新しいスレッドを開始します。Skillの自動発動に任せる構成（`rules/` は同梱しません）のため、ホストが自動でSkillを開かなかった場面では「hybrid subagentsで」と頼んでください。

### 役割と初期値（T3 Code）

| 役割 | `delegate_task` の `role` | 初期 `provider` | 初期モデル | 初期 `options` |
| --- | --- | --- | --- | --- |
| worker | `implementation` | `opencode` | `opencode-go/deepseek-v4.1-flash-fast` | `{"variant":"max"}` |
| scout | `research` | `opencode` | `opencode-go/muse-ember-1.1` | `{"variant":"xhigh"}` |
| reviewer | `review` | `codex` | `gpt-6.3-astra` | `{"reasoningEffort":"high"}` |
| designer | `design` | `claudeAgent` | `claude-opus-5-5` | `{"effort":"xhigh"}` |

`provider` には T3 Code の `orchestrator_capabilities` で `canRunChildTask: true` となる任意の `providerInstanceId`（`codex`, `claudeAgent`, `antigravity`, `opencode`, `pi` やカスタムインスタンス）を割り当てられます。OpenCode の `model` は `provider/model` 形式で指定し、推論強度は `options.variant` に渡します。`provider` または `driver` が `opencode` の役割で `model` だけを上書きする場合は、`provider`（または `driver`）も明示してください（例: `provider: "codex"` と `model: "gpt-6.1-sol"`）。`provider/model` 形式でないモデルは設定エラーになります。

### 普段の使い方（T3 Code）

- **起動と通知**: Mainがヘルパーの `t3 prepare` で役割設定とプロンプトを組み立て、T3 Codeの `delegate_task`（`mode: "async"`）を直接呼びます。完了時はT3 Codeが自動でMainを起こし、結果がそのまま返るため、herdr版のwatcher・`report.md`・`close --all` は不要です。
- **ワークスペース（`isolation`）**: 既定は `shared`（共有ワークスペース。並列時はファイル担当を分離）で、独立ブランチやPR単位の作業だけ `worktree` を使います。
- **再レビュー・修正**: 小さな指摘はMainが直接直し、再レビューや再チェックは `t3_thread_send` ではなく新しい `delegate_task` で起動します。
- **バックアップモデル自動切替**: T3 Code版には設けません。設定したプロバイダーやモデルが利用できない場合は勝手に別モデルへ差し替えず、ユーザーへ報告します。

### モデルの設定（T3 Code）

チャットで「workerのモデルを変えたい」と頼むと、`hybrid-subagents-models` Skillが `orchestrator_capabilities` の実一覧をもとに、利用可能なプロバイダー・モデル・オプション・保存先を順に確認して保存します。設定ファイルはherdr版と同じファイルの `t3.roles` セクションに保存され、共存します。

- ユーザー共通: `~/.config/hybrid-subagents/config.json`（`XDG_CONFIG_HOME` に従う）
- プロジェクト: リポジトリの `.agents/hybrid-subagents.json`（優先）

```json
{
  "t3": {
    "roles": {
      "worker": { "provider": "opencode", "model": "opencode-go/deepseek-v4.1-flash-fast", "options": { "variant": "max" } },
      "scout": { "provider": "antigravity", "model": "gemini-4-carbon", "options": { "thought_level": "high" } },
      "designer": { "provider": "claudeAgent", "model": "claude-opus-5-5", "options": { "effort": "xhigh", "fastMode": true } }
    }
  }
}
```

ヘルパーCLIから直接操作・診断もできます:

```text
node <skill-dir>/scripts/hybrid-subagents.ts config show --backend t3
node <skill-dir>/scripts/hybrid-subagents.ts config set worker --backend t3 --provider antigravity --model gemini-4-neon --options '{"thought_level":"high"}' --scope user
node <skill-dir>/scripts/hybrid-subagents.ts config reset --backend t3 --scope user
node <skill-dir>/scripts/hybrid-subagents.ts doctor --backend t3
```

## herdr版（Claude Code / Codex / GitHub Copilot CLI / OpenCode）

[herdr](https://herdr.dev) のペインで動くClaude Code・Codex・GitHub Copilot CLI・OpenCodeのどれをMainにしても、4種類の専門Agentを使い分けられるプラグインです。専門Agentは、役割ごとに指定したCLIを隣のペインで対話モード・フルアクセスで起動します。ベンダーの混在は「役割ごとにどのCLIを使うか」で実現し、各CLIのログイン・サブスクリプションをそのまま使います。設計の詳細は [docs/herdr-plugin-design.md](docs/herdr-plugin-design.md) を参照してください。

### 必要なもの

- **herdr 0.9.5以上**（TUI 版のペイン内、`HERDR_ENV=1`）または **herdr-core (`hc`)**（`HC_TERMINAL_ID` / `HC_TERMINAL_SOCKET`）。環境変数から自動判別します。
- Node.js 22.19以上。ヘルパーはTypeScriptのままビルドせずに実行します。
- 役割に割り当てたCLI（`claude`／`codex`／`copilot`／`opencode`）がPATH上にあり、ログイン済みであること。`opencode` は `provider/model` 形式のモデルID（例 `opencode-go/deepseek-v4.1-flash-fast`）を使います。起動前（ペイン分割前）に `opencode models --standalone` でモデルが利用可能か確認し、一覧になければ `model_unavailable` で停止します。
- 推奨（herdr TUI版）: `herdr integration install claude`（`codex`、`copilot`、`opencode` も同様）。herdr再起動後のセッション復帰に使われます。

### インストール

| ホスト | 手順 |
| --- | --- |
| Claude Code | `/plugin install hybrid-subagents --marketplace phni3j9a/hybrid-subagents`（2.1.275以上）。または `/plugin marketplace add phni3j9a/hybrid-subagents` の後に `/plugin install hybrid-subagents@hybrid-subagents` |
| Codex | `codex plugin marketplace add phni3j9a/hybrid-subagents` の後に `codex plugin add hybrid-subagents@hybrid-subagents` |
| GitHub Copilot CLI | `copilot plugin marketplace add phni3j9a/hybrid-subagents` の後に `copilot plugin install hybrid-subagents@hybrid-subagents` |

インストール後は新しいセッションを開始します。プラグインには2つのSkillが入ります。

- `hybrid-subagents`: 委任方針。T3 Codeやherdr/herdr-core内で委任が役立つときと、`[hybrid-subagents]` 通知が届いたときに使われます。
- `hybrid-subagents-models`: 役割ごとのプロバイダー／CLI・モデル・オプションの表示と変更。

Claude Codeでは `/hybrid-subagents:hybrid-subagents` のように、プラグイン名付きで表示されます。

### 役割と初期値

| 役割 | 担当 | CLI | モデル | 推論強度 |
| --- | --- | --- | --- | --- |
| worker | 実装、修正、周辺調査、局所テスト | opencode | `opencode-go/deepseek-v4.1-flash-fast` | `max` |
| scout | 対象ファイルが不明な読み取り探索、ログ解析、Web調査 | opencode | `opencode-go/muse-ember-1.1` | `xhigh` |
| reviewer | 変更によって導入された具体的な不具合の検出 | codex | `gpt-6.3-astra` | `high` |
| designer | 見た目の判断（デザイン案・モック・見た目の仕様、見た目だけの小さな変更、画面とデザインの見比べ） | claude | `claude-opus-5-5` | `xhigh` |

どの役割にも、どのCLI・モデルでも割り当てられます。Fastの初期値は全役割offです。

### 普段の使い方

herdrのペインでMainを起動し、普段どおり依頼します。Mainは委任が役立つと判断すると、ヘルパーで専門Agentを起動します。

- **配置**: herdr TUI版では最初の専門Agentを起動するとMainのペインが左40%・右60%に分かれ、専門Agentは右側に縦に積まれて高さが均等にそろいます（閉じるとそろえ直し、全部閉じると全幅に戻ります）。herdr-core (`hc`) ではレイアウトを変更せず、Mainの子ターミナルとしてバックグラウンド起動します（スマホアプリ等からの利用時に分割で狭くならないようにするため）。
- **完了通知**: Mainは専門Agentの起動後、待機や状態確認を繰り返さずにターンを終えます。見張り役のプロセスがherdrのイベントを購読し（ポーリングなし）、専門Agentが報告を書いて終わると、Mainが待機状態のときに `[hybrid-subagents]` で始まる1行の通知をMainに送ります。同時に終わった分は1回にまとめます。
- **報告**: 指示書と報告はリポジトリの外、`~/.local/state/hybrid-subagents/`（`XDG_STATE_HOME` に従う）に置きます。Reviewerを含め全役割が軽量なMarkdown（`report.md`）で報告します。報告がない場合は、同じ専門Agentに1回だけ再依頼します。
- **起動時の確認画面**: フォルダ信頼、Claude Codeのフルアクセス警告、Codexの更新案内は自動で承諾します。知らない画面で止まった場合はペインを残してMainに知らせます。
- **後片付け**: 不要になった専門AgentはMainが閉じます。タスクがすべて終わるとMainが全ペインを閉じ、実行用ファイルも削除します。Mainが終了した場合も、見張り役が専門Agentをすべて閉じます。

専門AgentはPi版と同じくフルアクセスで動き、Scout／Reviewerが編集しないのは役割指示によるものです。委任方針（UIの作業の分け方を含む）はPi版と同じで、Skillとして提供するため、ホストがSkillを使わなかった場面では「hybrid subagentsで」と頼んでください。

### モデルの設定

チャットで「workerのモデルを変えたい」のように頼むと、`hybrid-subagents-models` SkillがCLI・モデル・推論強度・Fast・保存先を順に確認して保存します。設定ファイルを直接編集することもできます。

- ユーザー共通: `~/.config/hybrid-subagents/config.json`（`XDG_CONFIG_HOME` に従う）
- プロジェクト: リポジトリの `.agents/hybrid-subagents.json`。プロジェクト設定が項目ごとに優先されます。

```json
{
  "roles": {
    "worker": { "runtime": "claude", "model": "claude-opus-5-5", "effort": "max", "fast": false, "args": [] }
  }
}
```

- `runtime` は `claude`、`codex`、`copilot`、`opencode` のいずれかです。
- `effort` を `null` にすると、CLIの既定値を使います。有効な値はCLIごとに検証し、モデルが対応しているかは起動時にCLIが確認します。
- `opencode` の `model` は `provider/model` 形式が必須です（例 `opencode-go/deepseek-v4.1-flash-fast`）。`effort` はOpenCodeのvariantとして渡されます（例 `effort: "max"` → `opencode-go/deepseek-v4.1-flash-fast#max`）。
- `opencode` はTUIに `--model` / `--variant` が無いため、`--standalone --auto` で起動し、`OPENCODE_CONFIG_CONTENT` の `model`、`default_agent: "build"`、`agents.build.model` でモデル・起動エージェント・variantを指定します。`default_agent` を固定しないとユーザー／プロジェクト設定の既定エージェント（例 `plan`）が使われ、`agents.build.model` のvariantが効きません。`--auto` は明示deny以外を自動承認します（フルアクセス）。
- OpenCodeがstateの `model.json` に保存したモデル別variant（TUIで選択したもの）は、`agents.build.model` のvariantより優先されます（例: 保存値 `high` が `#max` より優先）。
- `opencode` を起動するときは、ペインを分ける前に同じ環境で `opencode models --standalone` を実行し、設定した `provider/model` が一覧に無ければ `model_unavailable` で停止します（`opencode` のTUIは未ログインのモデルを指定されても黙って別モデルへフォールバックするため）。`opencode auth login` でプロバイダーにログインするか、`hybrid-subagents-models` Skillでモデルを変更してください。
- Fastは `claude`（`--settings {"fastMode":true}`）と `codex`（`service_tier="fast"`）だけで有効です。`copilot` と `opencode` はFast非対応で、指定時は警告してFastなしで起動します。
- `args` はCLIに追加で渡す引数です。
- 変更は、次に起動する専門Agentから反映されます。

### ヘルパーと診断

ヘルパーは `plugins/hybrid-subagents/skills/hybrid-subagents/scripts/hybrid-subagents.ts` です（インストール後は各ホストのプラグインキャッシュ内）。主にMainが使いますが、人が直接実行することもできます。結果はJSONで出力します。

```text
node <skill-dir>/scripts/hybrid-subagents.ts doctor        環境・設定・CLIの診断
node <skill-dir>/scripts/hybrid-subagents.ts list          このMainの専門Agent一覧
node <skill-dir>/scripts/hybrid-subagents.ts close --all   すべての専門Agentを閉じる
node <skill-dir>/scripts/hybrid-subagents.ts config show   役割ごとの実効設定
```

### 制約

- ログイン済みのCLIを使った実機での通し確認は継続中です。確認画面の自動承諾は、画面の文言に基づくベストエフォートです。
- Mainの入力欄に入力途中の文字があると、通知がその後ろにつながって送信されることがあります。通知はMainが待機状態のときだけ送ります。
- Windowsには対応していません。

アンインストールは、Claude Codeが `/plugin uninstall hybrid-subagents@hybrid-subagents`、Codexが `codex plugin remove hybrid-subagents@hybrid-subagents`、Copilot CLIが `copilot plugin uninstall hybrid-subagents` です。設定ファイルは手動で削除してください。

## 構成と互換性

| 場所 | 内容 |
| --- | --- |
| `agents/` | 名前空間付きの4つのネイティブAgent定義 |
| `skills/hybrid-subagents/SKILL.md` | 短い委任方針。Extensionもこの本文を読み、重複した方針を持たない |
| `extensions/hybrid-subagents.ts` | Mainへの自動適用、コマンド登録と準備状況の診断 |
| `src/models.ts` | 推奨初期値、モデル表現とFast対応判定 |
| `src/model-command.ts` | 役割別のモデル・Thinking・Fast選択メニュー |
| `src/native-settings.ts` | ネイティブ設定の読み取りと保存 |
| `plugins/hybrid-subagents/` | T3 Code・herdr・herdr-core対応プラグイン。`plugin.json`（Codex・Copilot CLI・Antigravity）と `.claude-plugin/plugin.json`（Claude Code）、Skill、バックエンド別リファレンス（`references/{t3-code,herdr}.md`）、役割の指示書、ヘルパー |
| `.claude-plugin/`、`.agents/plugins/`、`.github/plugin/` | Claude Code・Codex・Copilot CLI向けのマーケットプレイス |

プラグイン一式（`plugins/hybrid-subagents/`）はnpmで配布するPi版パッケージには含めません。

Mainへの適用にはPiの構造化prompt sectionを使い、他のExtensionの指示やprompt cacheを維持します。子AgentへMain用ポリシーを再注入しません。組み込みの `worker`、`scout`、`reviewer` は上書きしません。

Hybrid Subagentsは必須子拡張を登録しません。他のホストExtensionの登録を奪わず、bili等の子拡張・圧縮設定も変更しません。

設定の保存では、同梱したpi-subagentsの内部設定エディターを1つのadapter（`src/native-settings.ts`）から呼び出します。ファイルロック・原子的保存・他フィールドの維持・プロジェクトルート解決を共有するためです。依存バージョンを更新するときはこのadapterの互換性も確認してください。

セッション復帰の可否・保持期間・並列実行・Fleet UIはpi-subagents側の仕様と設定に従います。プロセス終了後の復帰をHybrid Subagentsが独自に保証するものではありません。FleetView等のUIは別途利用でき、Hybrid Subagentsには同梱しません。

アンインストール:

```sh
pi remove npm:pi-hybrid-subagents
```

GitHubから導入した場合は `pi remove git:github.com/phni3j9a/hybrid-subagents` です。旧名で登録した場合は `pi remove git:github.com/phni3j9a/HyAgents` を使ってください。GitHubの旧URLは新URLへリダイレクトされますが、Piの登録ソース文字列は自動で変わりません。

その後 `/reload` またはPiを再起動します。同梱したpi-subagentsも一緒に外れます。引き続き使う場合は `pi install npm:pi-subagents` で別に登録してください。

## 開発・検証

```sh
npm ci
npm run check
npm pack --dry-run
```

テストは一時ディレクトリを使い、実際のPi／pi-subagentsのAgent発見、起動前の契約解決、子セッション起動、標準Fastのpriority付与と他ホスト拡張との共存、per-run overrideの受け入れ、保持セッションの再オープン、ReviewerのMarkdown出力指示を確認します。通常のテストは外部モデルへリクエストを送らず、ユーザーの認証・Pi設定を変更しません。

実モデルの応答品質、費用、プロバイダーの認証成功、実作業を伴う並列実行／Resumeは、認証済み環境で別途確認してください。

プラグイン版のテストは、T3 Code用の設定解決・`t3 prepare`・`doctor --backend t3`・CLI入出力に加え、メモリ上の擬似herdr／herdr-coreと偽のコマンド・ソケットを使って、herdr向け設定解決、各CLIの起動引数、ペイン配置、起動・追加指示・終了、見張り役の通知と後片付け、通信形式、マニフェストの整合性を確認します。マニフェストは `claude plugin validate --strict` でも確認できます。

参考: [Pi](https://github.com/earendil-works/pi)、[pi-subagents](https://github.com/nicobailon/pi-subagents)、[Oh My Pi](https://github.com/can1357/oh-my-pi)。由来とライセンスは [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) を参照してください。
