# DGP Etiquetas

App da DGP para abrir etiquetas (ZPL, PDF ou imagem) do Mercado Livre, Amazon, Shopee e TikTok Shop e imprimir direto na impressora térmica — no PC e no celular.

## O que ele faz

- **Abre e reconhece sozinho:** etiqueta SKU 40 × 25 (rolo de 2 colunas), Master, Place e Flex 100 × 150, Amazon FNSKU 50 × 25 e outros tamanhos.
- **Imprime direto na impressora**, sem PDF e sem OpenLabel:
  - **PC (Chrome ou Edge):** pela porta da impressora (Bluetooth ou USB que aparece como porta COM).
  - **Android (Chrome):** por Bluetooth.
  - **iPhone:** o Safari não libera Bluetooth para sites. Use **Compartilhar PDF**, ou abra o app pelo navegador **Bluefy** (grátis) para tentar imprimir direto.
- **Linguagens:** TSPL (Tomate MDK-022, Elgin L42, Xprinter, Knup…) e ZPL (Zebra, Argox…).
- **Alinhamento salvo por rolo**, com teste de alinhamento. Padrão já calibrado na MDK-022: coluna esquerda −1,5 mm.
- **PDF no tamanho exato** (baixar ou compartilhar) para qualquer impressora.
- **Funciona sem internet** depois de instalado. Nada sai do aparelho.

## Testar no PC (antes de publicar)

Abra um terminal nesta pasta e rode:

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Depois abra `http://localhost:8765` no Chrome ou Edge. Para testar o modo offline, use `http://localhost:8765/?sw=1`.

> Abrir o `index.html` com dois cliques **não funciona**: a impressão direta e o modo offline exigem um endereço `https://` ou `localhost`.

## Endereço do app

**https://dgpacton.github.io/dgp-etiquetas/**

Código em <https://github.com/DGPACTON/dgp-etiquetas> (GitHub Pages, ramo `main`, pasta raiz).

O código fica público, mas **nenhuma etiqueta ou dado de cliente sobe para lá** — tudo é processado no aparelho.

## Instalar

- **PC:** abra o endereço no Chrome ou Edge → ícone **Instalar** na barra de endereço. Depois dá para abrir `.zpl`, `.txt` e `.pdf` com o DGP Etiquetas.
- **Android:** abra no Chrome → menu ⋮ → **Instalar app**. Ele passa a aparecer em **Compartilhar** nos arquivos.
- **iPhone:** abra no Safari → **Compartilhar → Adicionar à Tela de Início**.

## Publicar uma atualização

Ao mudar qualquer arquivo, aumente a versão em `sw.js` (`VERSION`) e em `js/app.js` (`VERSION`). Sem isso os aparelhos continuam com a cópia antiga salva. Depois, nesta pasta:

```powershell
git add -A
git commit -m "Atualiza o app"
git push
```

## Licenças

Usa zpl-renderer-js / Zebrash (MIT), jsPDF (MIT) e PDF.js (Apache 2.0). Textos das licenças na pasta `licenses/`.
