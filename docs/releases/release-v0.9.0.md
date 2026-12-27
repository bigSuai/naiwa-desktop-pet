## 奶蛙多了四个新姿势

![捧爱心](https://raw.githubusercontent.com/bigSuai/naiwa-desktop-pet/v0.9.0/themes/naiwa/assets/naiwa-moment-heart.png) ![仔细看看](https://raw.githubusercontent.com/bigSuai/naiwa-desktop-pet/v0.9.0/themes/naiwa/assets/naiwa-moment-inspect.png) ![喝杯茶](https://raw.githubusercontent.com/bigSuai/naiwa-desktop-pet/v0.9.0/themes/naiwa/assets/naiwa-moment-tea.png) ![浇浇花](https://raw.githubusercontent.com/bigSuai/naiwa-desktop-pet/v0.9.0/themes/naiwa/assets/naiwa-moment-garden.png)

普通模式待机时，用鼠标左键双击奶蛙的右半边，它会捧出爱心。连点三下，它会拿出放大镜。鼠标静置约 20 秒，还有机会看到它喝茶、浇花。贴边时把鼠标移到奶蛙身上，也能随机看到这些姿势。

双击左半边仍然可以戳一戳奶蛙，连点四下会随机大笑或跳起。下载并解压源码后，可在浏览器打开 `themes/naiwa/preview.html`，查看全部 26 个动作和触发方式。

## 动画和交互

- 待机循环保留原来的 3.3 秒，加入过渡帧后共 198 帧。实际流畅度受设备和系统负载影响。
- 快速切换工作、思考和待机时减少闪烁。加载较慢的旧图不会再覆盖新状态，图片损坏时保留可用画面。
- 轻点时手抖不容易拖走奶蛙。快速拖动松手能落到最后的位置，贴边动画途中调整大小也能生效。
- 开启待机省电后，动画会在静置几秒后暂停。把鼠标移到奶蛙身上即可恢复。
- 改进 Windows 终端定位，减少传输的进程信息。系统负载很高时，终端识别仍可能超时。

## Windows 下载

| 设备 | 安装版 | 便携版 |
| --- | --- | --- |
| Intel / AMD 电脑 | [下载 x64 安装版](https://github.com/bigSuai/naiwa-desktop-pet/releases/download/v0.9.0/Naiwa-Desktop-Pet-Setup-0.9.0-x64.exe) | [下载 x64 便携版](https://github.com/bigSuai/naiwa-desktop-pet/releases/download/v0.9.0/Naiwa-Desktop-Pet-Portable-0.9.0-x64.exe) |
| Windows on ARM | [下载 ARM64 安装版](https://github.com/bigSuai/naiwa-desktop-pet/releases/download/v0.9.0/Naiwa-Desktop-Pet-Setup-0.9.0-arm64.exe) | [下载 ARM64 便携版](https://github.com/bigSuai/naiwa-desktop-pet/releases/download/v0.9.0/Naiwa-Desktop-Pet-Portable-0.9.0-arm64.exe) |

升级前请退出旧版。便携版需要手动替换程序，设置和聊天数据仍保存在当前用户的应用数据目录。聊天功能需自行配置 API。

本版未进行代码签名，Windows 可能提示未知发布者。请从本仓库下载并用 `SHA256SUMS.txt` 核对文件。ARM64 为交叉构建，未在 ARM64 设备上实测。本次仅发布 Windows 二进制包。

[本版源码及 AGPL-3.0-only 许可证](https://github.com/bigSuai/naiwa-desktop-pet/tree/v0.9.0) · [素材来源及权利说明](https://github.com/bigSuai/naiwa-desktop-pet/blob/v0.9.0/themes/naiwa/THIRD-PARTY-NOTICES.md) · [与 v0.8.4 比较](https://github.com/bigSuai/naiwa-desktop-pet/compare/v0.8.4...v0.9.0)
