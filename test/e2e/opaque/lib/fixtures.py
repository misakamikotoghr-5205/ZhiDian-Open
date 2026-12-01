"""Authentic binary fixture builders for opaque-box E2E tests.

All generated files live strictly inside an isolated temporary directory created via tempfile.mkdtemp().
ZERO fake plain-text disguised as .docx/.xlsx/.pdf — every binary fixture is a genuine OOXML ZIP,
genuine %PDF (via pdf-lib), or genuine PIL-encoded PNG/JPEG/WebP image.
"""
from __future__ import annotations

import io
import os
import zipfile
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape as xml_escape

from PIL import Image, ImageDraw


def _png_bytes(
    width: int = 320,
    height: int = 200,
    bg_rgba: tuple[int, int, int, int] = (0, 0, 0, 0),
    fg_rgba: tuple[int, int, int, int] = (40, 140, 230, 255),
    fg_box: tuple[int, int, int, int] | None = None,
) -> bytes:
    im = Image.new("RGBA", (width, height), bg_rgba)
    draw = ImageDraw.Draw(im)
    if fg_box is None:
        fg_box = (width // 4, height // 5, width * 3 // 4, height * 4 // 5)
    draw.rectangle(fg_box, fill=fg_rgba)
    # Add a contrasting accent stripe inside foreground so pixel ops (sharpen/brightness) produce strong deltas
    inner = (
        fg_box[0] + max(4, (fg_box[2] - fg_box[0]) // 5),
        fg_box[1] + max(4, (fg_box[3] - fg_box[1]) // 4),
        fg_box[2] - max(4, (fg_box[2] - fg_box[0]) // 5),
        fg_box[3] - max(4, (fg_box[3] - fg_box[1]) // 4),
    )
    if inner[2] > inner[0] and inner[3] > inner[1]:
        draw.rectangle(inner, fill=(220, 90, 50, 255))
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return buf.getvalue()


def build_rgba_png(
    path: str | os.PathLike[str],
    width: int = 320,
    height: int = 200,
    bg_rgba: tuple[int, int, int, int] = (0, 0, 0, 0),
    fg_rgba: tuple[int, int, int, int] = (40, 140, 230, 255),
    fg_box: tuple[int, int, int, int] | None = None,
) -> str:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(_png_bytes(width, height, bg_rgba, fg_rgba, fg_box))
    return str(p)


def build_rgb_image(
    path: str | os.PathLike[str],
    fmt: str = "JPEG",
    width: int = 320,
    height: int = 200,
    bg_rgb: tuple[int, int, int] = (32, 64, 128),
    fg_rgb: tuple[int, int, int] = (230, 150, 45),
) -> str:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    im = Image.new("RGB", (width, height), bg_rgb)
    draw = ImageDraw.Draw(im)
    draw.rectangle((width // 5, height // 5, width * 4 // 5, height * 4 // 5), fill=fg_rgb)
    im.save(p, format=fmt)
    return str(p)


def build_docx(
    path: str | os.PathLike[str],
    title: str,
    sections: list[tuple[str, list[str]]] | None = None,
    paragraphs: list[str] | None = None,
    tables: list[list[list[str]]] | None = None,
    embed_png_bytes: bytes | None = None,
) -> str:
    """Create a genuine OOXML .docx archive readable by mammoth, outlineOf(), and zipfile+ET."""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)

    body_parts: list[str] = []

    def add_para(text: str, style: str | None = None) -> None:
        ppr = f'<w:pPr><w:pStyle w:val="{xml_escape(style)}"/></w:pPr>' if style else ""
        body_parts.append(
            f"<w:p>{ppr}<w:r><w:t xml:space=\"preserve\">{xml_escape(text)}</w:t></w:r></w:p>"
        )

    if title:
        add_para(title, style="Heading1")

    for heading, lines in sections or []:
        if heading:
            add_para(heading, style="Heading2")
        for ln in lines:
            add_para(ln)

    for para in paragraphs or []:
        add_para(para)

    for tbl in tables or []:
        rows_xml = []
        for row in tbl:
            cells_xml = "".join(
                f"<w:tc><w:p><w:r><w:t>{xml_escape(str(cell))}</w:t></w:r></w:p></w:tc>"
                for cell in row
            )
            rows_xml.append(f"<w:tr>{cells_xml}</w:tr>")
        body_parts.append(f"<w:tbl>{''.join(rows_xml)}</w:tbl>")

    has_img = embed_png_bytes is not None
    if has_img:
        body_parts.append(
            """<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
            <wp:extent cx="1905000" cy="1143000"/>
            <wp:docPr id="1" name="Picture 1"/>
            <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                  <pic:nvPicPr><pic:cNvPr id="0" name="image1.png"/><pic:cNvPicPr/></pic:nvPicPr>
                  <pic:blipFill><a:blip r:embed="rIdImg1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
                  <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="1143000"/></a:xfrm>
                  <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
                </pic:pic>
              </a:graphicData>
            </a:graphic>
            </wp:inline></w:drawing></w:r></w:p>"""
        )

    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
        ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        f"<w:body>{''.join(body_parts)}<w:sectPr/></w:body></w:document>"
    )

    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        + ('<Default Extension="png" ContentType="image/png"/>' if has_img else "")
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        "</Types>"
    )

    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        "</Relationships>"
    )

    doc_rels_items = [
        '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    ]
    if has_img:
        doc_rels_items.append(
            '<Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>'
        )
    doc_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + "".join(doc_rels_items)
        + "</Relationships>"
    )

    styles_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>'
        '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>'
        "</w:styles>"
    )

    with zipfile.ZipFile(p, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("word/_rels/document.xml.rels", doc_rels)
        zf.writestr("word/document.xml", doc_xml)
        zf.writestr("word/styles.xml", styles_xml)
        if has_img and embed_png_bytes is not None:
            zf.writestr("word/media/image1.png", embed_png_bytes)

    return str(p)


def build_xlsx(
    bridge: Any,
    path: str | os.PathLike[str],
    sheets: list[dict[str, Any]],
    template: str = "business",
) -> str:
    """Create a genuine OOXML .xlsx via ZhiDian's real writeXlsx()."""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    res = bridge.call(
        "fixture:writeXlsx",
        {"path": str(p), "sheets": sheets, "template": template},
    )
    if not res.get("ok"):
        raise AssertionError(f"Failed to build XLSX fixture {p}: {res}")
    return str(p)


def build_pdf(
    bridge: Any,
    path: str | os.PathLike[str],
    lines: list[str],
    embed_png_path: str | None = None,
) -> str:
    """Create a genuine %PDF document via pdf-lib."""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    res = bridge.call(
        "fixture:writePdf",
        {"path": str(p), "lines": lines, "embedPngPath": embed_png_path},
    )
    if not res.get("ok"):
        raise AssertionError(f"Failed to build PDF fixture {p}: {res}")
    return str(p)


def build_financial_rows() -> list[list[Any]]:
    return [
        ["部门", "Q3(万元)", "Q4(万元)", "同比变化"],
        ["产品订阅", 128.5, 186.2, "+44.9%"],
        ["企业授权", 84.0, 119.8, "+42.6%"],
        ["云端算力成本", -22.4, -11.2, "-50.0%"],
        ["净利润", 190.1, 294.8, "+55.1%"],
    ]


def build_launch_bundle(temp_dir: str | os.PathLike[str], bridge: Any) -> dict[str, str]:
    """Create a complete 4-file multi-modal launch bundle (.docx, .xlsx, .pdf, RGBA .png)."""
    d = Path(temp_dir)
    d.mkdir(parents=True, exist_ok=True)
    png_path = build_rgba_png(
        d / "首页海报.png",
        width=360,
        height=240,
        bg_rgba=(0, 0, 0, 0),
        fg_rgba=(40, 130, 235, 255),
    )
    docx_path = build_docx(
        d / "产品发布方案.docx",
        title="星辰科技 Q4 旗舰发布方案",
        sections=[
            (
                "一、核心产品升级",
                [
                    "全面升级 Qwen3.5-9B-Fused 离线多模态推理引擎，3.89GB 极简部署。",
                    "支持框选多文件直接生成可编辑交互式 PPT 工坊与 8 套设计师主题。",
                ],
            ),
            (
                "二、商业目标与里程碑",
                [
                    "Q4 净利润达到 294.8 万元，同比增长 55.1%。",
                    "完成企业级离线安全审计与 42 项本地文档引擎全量解锁。",
                ],
            ),
        ],
        embed_png_bytes=Path(png_path).read_bytes(),
    )
    xlsx_path = build_xlsx(
        bridge,
        d / "Q4财务报表.xlsx",
        [{"name": "季度经营", "rows": build_financial_rows()}],
        template="business",
    )
    pdf_path = build_pdf(
        bridge,
        d / "销售数据.pdf",
        [
            "ZhiDian Q4 Regional Sales Summary",
            "Subscription Revenue: 186.2M (+44.9%)",
            "Enterprise License: 119.8M (+42.6%)",
            "Net Profit Target: 294.8M (+55.1%)",
        ],
        embed_png_path=png_path,
    )
    return {
        "docx": docx_path,
        "xlsx": xlsx_path,
        "pdf": pdf_path,
        "png": png_path,
    }


def build_contract_pair(
    temp_dir: str | os.PathLike[str],
    include_xss: bool = False,
) -> tuple[str, str]:
    """Create two genuine OOXML .docx contracts with high-risk numeric/date/party edits + low-risk tweak."""
    d = Path(temp_dir)
    d.mkdir(parents=True, exist_ok=True)
    v1_paras = [
        "第一条 服务范围：乙方应按照约定向甲方提供企业软件部署与运维支持服务。",
        "第二条 付款周期：甲方应在验收合格后 30日 内向乙方支付全部合同价款人民币 120 万元。",
        "第三条 违约责任：如任意一方违约，违约金比例为合同总额的 5%。",
        "第四条 保密义务：双方应对合作期间获知的商业机密严格保密，期限为两年。",
        "第五条 争议解决：双方友好协商解决，协商不成提交北京市仲裁委员会仲裁。",
    ]
    v2_paras = [
        "第一条 服务范围：丙方（第三方分包商）应承担全部现场硬件部署，甲方保留随时单方终止权。",
        "第二条 付款周期：甲方应在验收合格后 15日 内向乙方支付全部合同价款人民币 180 万元。",
        "第三条 违约责任：如任意一方违约，违约金比例为合同总额的 15%。",
        "第四条 保密义务：双方应对合作期间获知的商业机密严格保密，期限为两年。",
        "第五条 争议解决：双方本着诚实信用原则友好协商解决，协商不成提交北京市仲裁委员会仲裁。",
    ]
    if include_xss:
        v2_paras.append(
            '第六条 附加条款：<script>window.__xss=1</script><img src=x onerror="window.__xss=2">\'"<svg onload=alert(1)>'
        )
    p1 = build_docx(d / "采购合同_v1.docx", title="年度技术服务合同 v1", paragraphs=v1_paras)
    p2 = build_docx(d / "采购合同_v2.docx", title="年度技术服务合同 v2", paragraphs=v2_paras)
    return p1, p2
