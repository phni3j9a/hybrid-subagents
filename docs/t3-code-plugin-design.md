# Hybrid Subagents for T3 Code 設計書

状態: プラグイン `0.4.0` として実装済み。

## 1. 目的と位置づけ

既存の `plugins/hybrid-subagents/` プラグインをマルチバックエンド化し、herdr / herdr-core に加えて **T3 Code** 上でも 4 役割（`worker` / `scout` / `reviewer` / `designer`）をネイティブに使い分けられるようにします。

- **Main ホスト**: Antigravity、Claude Code、Codex、OpenCode など T3 Code 上で動く各プロバイダー
- **子プロバイダー**: T3 Code の `orchestrator_capabilities` で `canRunChildTask: true` となる全プロバイダー（`codex`, `claudeAgent`, `antigravity`, `opencode`, `pi`, カスタムインスタンス等）
- **対象外**: バックアップモデルの自動切替（プロバイダー／モデル利用不可時は差し替えずにユーザーへ報告）、Antigravity 向けの常時注入ルール（`rules/` は同梱せず Skill の `description` で運用）

## 2. 実行方式（MCP 直呼び + 軽量ヘルパー）

T3 Code は `orchestrator_capabilities` / `delegate_task` / `task_cancel` / `t3_thread_read` によるクロスプロバイダー委任・非同期完了通知・UI 表示を標準装備しているため、herdr 版のペイン管理・watcher・一時報告ファイル（`report.md`）・後片付け（`close --all`）はすべて不要です。

- **起動・キャンセル・結果回収**: Main エージェントが T3 Code の `delegate_task` を直接呼ぶ。
  - 全ホスト共通の正規インターフェースであるため、`T3_ACP_MCP_*` の有無に依存せず Antigravity / Claude Code / Codex / OpenCode で同じ手順が動作する。
- **ヘルパー CLI（`scripts/hybrid-subagents.ts`）の責務**:
  - `t3 prepare --role <role> [--isolation shared|worktree] [--title ...]`: 設定解決（`project > user > default`）と `roles/<role>.md` の合成を 1 回で行い、`delegate_task` にそのまま渡せる `target`, `delegateRole`, `isolation`, `task` を JSON で返す。
  - `config show|set|reset --backend t3`: `t3.roles` の表示・保存・初期化。
  - `doctor --backend t3`: Node.js バージョンと T3 設定の妥当性を診断。

## 3. 環境判別と Skill 構成

```text
plugins/hybrid-subagents/
  plugin.json
  .claude-plugin/plugin.json
  skills/
    hybrid-subagents/
      SKILL.md                  共通の委任方針 + 環境判別（T3 Code 優先 → herdr / herdr-core）
      references/t3-code.md     T3 Code 固有手順
      references/herdr.md       herdr / herdr-core 固有手順
      roles/{worker,scout,reviewer,designer}.md
      scripts/hybrid-subagents.ts
      scripts/lib/*.ts
    hybrid-subagents-models/
      SKILL.md                  T3 Code（orchestrator_capabilities 連動）と herdr の設定案内
```

- `SKILL.md` を短く保ち、バックエンド固有手順を `references/` へ分離することでコンテキスト消費と誤操作を抑えます。
- 自分が子スレッド／サブエージェントの場合は委任しません（T3 Code 既定のシステム指示＋ブリーフ末尾の明示指示の二重ガード）。

## 4. 設定スキーマ（`t3.roles`）

保存先は herdr 版と同じファイル（`~/.config/hybrid-subagents/config.json` / `<repo>/.agents/hybrid-subagents.json`）に `t3.roles` セクションとして共存させます。

```json
{
  "roles": { "...": "herdr / herdr-core 用" },
  "t3": {
    "roles": {
      "worker":   { "provider": "codex",       "model": "gpt-6.2-sol",      "options": { "reasoningEffort": "high" } },
      "scout":    { "provider": "codex",       "model": "gpt-6.1-terra",    "options": { "reasoningEffort": "high" } },
      "reviewer": { "provider": "codex",       "model": "gpt-6.2-astra",    "options": { "reasoningEffort": "high" } },
      "designer": { "provider": "claudeAgent", "model": "claude-fable-5-2", "options": { "effort": "xhigh" } }
    }
  }
}
```

- `provider`: T3 Code の `providerInstanceId`
- `driverKind`（任意）: `providerInstanceId` と `driverKind` が異なるカスタムインスタンス時に指定
- `model`: カタログ上のモデル ID
- `options`: `Record<string, string | boolean>`。`t3 prepare` では空 `{}` でも `target.options` に明示的に含めることで、T3 Code 側の「親スレッドのオプション継承」を意図どおりにクリアします。
- 上位レイヤーや `config set --backend t3` で `provider` を切り替えた際、同指定に `options` / `driverKind` が無ければ旧プロバイダーの値をクリアし、非互換オプションの混入を防ぎます。

## 5. ワークスペースとレビューの運用

- **`isolation`**: 既定は `shared`（共有ワークスペース、並列時はファイル担当分離）。独立ブランチや PR 単位の作業だけ `worktree` を指定します。
- **Reviewer 出力**: Pi 版・herdr 版・T3 Code 版すべてで JSON スキーマ検証を廃止し、軽量な Markdown 形式（`Verdict` / `Summary` / `Findings`）に統一しました。
- **再レビュー・再チェック**: T3 Code の規約に従い、`t3_thread_send` ではなく新しい `delegate_task` を起動します。小さな修正は Main が直接行います。
