# Pesquisa de VLM pequeno para o executor (PDF-05)

Data: 2026-11-20. Status: pesquisa em fontes públicas. Nenhum modelo foi baixado nem rodado.
Roadmap: `docs/planejamento.md`, item PDF-05 "Candidatos de VLM pequeno" (P1). Bloqueio relacionado: PDF-21 (sem CUDA na RX 7600).

Tarefa do modelo: dado um screenshot e uma instrução, devolver coordenada ou elemento de UI (grounding).

## Máquina alvo

Windows 11, AMD Radeon RX 7600 (8 GB VRAM, RDNA3, gfx1102, sem CUDA), Ryzen 5 5600, 16 GB RAM.

## Critérios

- Pesos + projetor de visão com folga na VRAM de 8 GB (estimativa: até ~6 GB).
- Licença Apache-2.0 ou MIT preferida.
- Runtime que use a GPU AMD sem CUDA: Ollama (Vulkan ou ROCm), llama.cpp (Vulkan) ou ONNX Runtime (DirectML).
- Números de grounding publicados pelos autores, com fonte. Números não repetidos aqui foram medidos por nós e estão marcados.

## Runtimes no Windows com AMD

- **Ollama**: no Windows, Vulkan vem ativo por padrão quando o backend está instalado ([docs Ollama GPU](https://docs.ollama.com/gpu)). A lista de GPUs AMD da documentação inclui `7600` ([docs Ollama GPU](https://docs.ollama.com/gpu)). A documentação pede driver ROCm v7/HIP7 no Windows para esse caminho ([docs Ollama GPU](https://docs.ollama.com/gpu)).
- **AMD HIP SDK for Windows 7.2.0**: RX 7600 (gfx1102) tem Runtime ✅ e HIP SDK ✅ ([requisitos](https://rocm.docs.amd.com/projects/install-on-windows/en/latest/reference/system-requirements.html)).
- **llama.cpp**: backend Vulkan. Build no Windows: `cmake -B build -DGGML_VULKAN=ON` e `cmake --build build --config Release` ([docs/build.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md)). Modelos de visão: `-m modelo.gguf --mmproj mmproj.gguf` ([docs/multimodal.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md)).
- **ONNX Runtime / DirectML**: DirectML é uma biblioteca DirectX 12 para ML no Windows, com aceleração em GPUs de vários fabricantes ([docs ONNX Runtime](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html)). **Não testado na RX 7600.**
- **CUDA**: não se aplica à RX 7600.

## Candidatos

Tamanhos de arquivo vêm do Hugging Face (API `blobs=true`). São o piso de VRAM para os pesos, não VRAM medida.

| # | Modelo | Params | Licença | Grounding publicado (autor) | Runtime disponível | Pesos aprox. |
|---|---|---|---|---|---|---|
| 1 | **UI-TARS-2B-SFT** ([card](https://huggingface.co/bytedance-research/UI-TARS-2B-SFT)) | 2B | Apache-2.0 | ScreenSpot v1 avg 82,3; ScreenSpot v2 avg 84,7; ScreenSpot-Pro avg 27,7 | llama.cpp com GGUF comunitário [bartowski](https://huggingface.co/bartowski/UI-TARS-2B-SFT-GGUF): Q8_0 1,89 GB + mmproj f16 1,33 GB. Ollama: não encontrado na busca | ~3,2 GB (Q8_0 + mmproj) |
| 2 | **UI-TARS-1.5-7B** ([card](https://huggingface.co/ByteDance-Seed/UI-TARS-1.5-7B)) | 7B | Apache-2.0 | ScreenSpot-Pro 61,6 | llama.cpp com GGUF comunitário [mradermacher](https://huggingface.co/mradermacher/UI-TARS-1.5-7B-GGUF): Q4_K_M 4,68 GB + mmproj Q8 0,86 GB. Ollama: não encontrado | ~5,5 GB; pouca margem para contexto |
| 3 | **ShowUI-2B** ([card](https://huggingface.co/showlab/ShowUI-2B), [paper](https://arxiv.org/abs/2411.17465)) | 2B (base Qwen2-VL-2B) | MIT | 75,1% de acurácia zero-shot em grounding de screenshot (resumo do paper; benchmark exato não confirmado no resumo) | GGUF comunitário [localattention](https://huggingface.co/localattention/ShowUI-2B-Q4_K_M-GGUF): Q4_K_M 1,12 GB. Sem mmproj confirmado. Ollama: não encontrado | ~1,1 GB (Q4) |
| 4 | **OS-Atlas-Base-4B** ([card](https://huggingface.co/OS-Copilot/OS-Atlas-Base-4B), [paper](https://arxiv.org/abs/2410.23218)) | 4B (base InternVL2-4B) | Apache-2.0 | ScreenSpot-v2: 71,9 (4B) e 84,1 (7B), como reportado no card do UI-TARS-2B-SFT ([card](https://huggingface.co/bytedance-research/UI-TARS-2B-SFT)) | Sem GGUF encontrado na busca. Só transformers | fp16 ~8 GB (estimativa: 4B × 2 bytes). Não cabe com folga |
| 5 | **Qwen3-VL-2B-Instruct** ([card](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct), [report](https://arxiv.org/abs/2511.21631)) | 2B | Apache-2.0 | **Não verificado para 2B.** O report avalia ScreenSpot, ScreenSpot-Pro e OSWorldG, mas não consegui extrair números do 2B | Ollama oficial [`qwen3-vl:2b`](https://ollama.com/library/qwen3-vl) (1,9 GB). GGUF oficial ggml-org: Q8_0 1,83 GB + mmproj Q8 0,45 GB ([repo](https://huggingface.co/ggml-org/Qwen3-VL-2B-Instruct-GGUF)) | ~2,3 GB (Q8 + mmproj) |
| 6 | **Qwen2.5-VL-3B-Instruct** ([card](https://huggingface.co/Qwen/Qwen2.5-VL-3B-Instruct), [report](https://arxiv.org/abs/2502.13923)) | 3B | **qwen-research** (não Apache/MIT; ler os termos antes de usar) | ScreenSpot 55,5; ScreenSpot-Pro 23,9 ([card](https://huggingface.co/Qwen/Qwen2.5-VL-3B-Instruct)) | Ollama oficial [`qwen2.5vl:3b`](https://ollama.com/library/qwen2.5vl) (3,2 GB). GGUF ggml-org listado no [multimodal.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md) | ~3,2 GB |

Notas sobre os números:
- ScreenSpot, ScreenSpot v2 e ScreenSpot-Pro são benchmarks diferentes. Não comparar entre colunas de benchmarks diferentes.
- Todos os números são reportados pelos autores, em configurações deles. Não reproduzimos nenhum.

### Complemento (não é VLM)

- **OmniParser v2.0** ([card](https://huggingface.co/microsoft/OmniParser-v2.0), [paper](https://arxiv.org/abs/2408.00203)): detecta elementos e gera legendas, para um LLM escolher o alvo. Licença: o card diz que o `icon_detect` original é AGPL-3.0 e que `icon_detect_v3` tem pesos MIT. Média de 39,6 em ScreenSpot-Pro segundo o card (configuração do LLM não confirmada). Relevante para PDF-19 (set-of-marks). Latência: 0,6 s/frame em A100 e 0,8 s em RTX 4090 ([card](https://huggingface.co/microsoft/OmniParser-v2.0)). Não medido na RX 7600.

### Descartados

- **Florence-2-base** ([card](https://huggingface.co/microsoft/Florence-2-base)): MIT, mas o card cita grounding de frase, sem benchmark de GUI.
- **SmolVLM-256M** ([card](https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct)): Apache-2.0, mas o card não traz avaliação de grounding ou GUI.

## Recomendação: os dois primeiros a testar

1. **UI-TARS-2B-SFT via llama.cpp (Vulkan)**. Melhor evidência publicada entre os modelos até 4B desta lista: ScreenSpot v2 84,7 contra 71,9 do OS-Atlas-4B, ambos no card dos autores ByteDance. Apache-2.0, ~3,2 GB.
   - Risco: o GGUF é comunitário (o oficial está linkado no card, mas não abriu sem login nesta verificação). Também não verifiquei o formato de prompt e de coordenadas do UI-TARS. Precisará de um adaptador no executor.
   - Como:
     ```
     cmake -B build -DGGML_VULKAN=ON
     cmake --build build --config Release
     llama-server -m UI-TARS-2B-SFT-Q8_0.gguf --mmproj mmproj-UI-TARS-2B-SFT-f16.gguf
     ```
     Baixar os dois arquivos do repo [bartowski/UI-TARS-2B-SFT-GGUF](https://huggingface.co/bartowski/UI-TARS-2B-SFT-GGUF). O caminho do binário depende do gerador do CMake.

2. **Qwen3-VL-2B-Instruct via Ollama**. Setup mais simples: tag oficial, 1,9 GB, Apache-2.0.
   - Risco: não achei número de grounding do 2B em fonte verificável. Precisa medir antes de confiar.
   - Como: `ollama pull qwen3-vl:2b`. Alternativa com llama.cpp: `llama-server -hf ggml-org/Qwen3-VL-2B-Instruct-GGUF` (projetor carregado por padrão, conforme [multimodal.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md)).

Teste sugerido: os dois no mesmo lote de ~50 screenshots rotulados (PDF-22). Medir acerto de clique (dentro da caixa do elemento), tempo por inferência e VRAM real no RX 7600. Em seguida decidir.

## Não verificado

- Nenhum modelo foi rodado. VRAM aqui é tamanho de arquivo, não medida.
- Grounding do Qwen3-VL-2B: sem número verificado.
- Formato de prompt e de coordenadas do UI-TARS-2B-SFT: não lido.
- Ollama usando Vulkan na RX 7600 na prática: só a documentação foi lida.
- Repo oficial de GGUF do UI-TARS (`bytedance-research/UI-TARS-2B-gguf`): retornou 401 sem login.
- Licença dos GGUF comunitários: assumida igual à do modelo original. O card do bartowski declara apache-2.0.
- ShowUI-2B (base Qwen2-VL-2B): suporte no llama.cpp e existência de mmproj não verificados.
- Não pesquisei nesta rodada modelos fora da lista (por exemplo Moondream ou gerações mais novas de VLMs).
