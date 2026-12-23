# -*- coding: utf-8 -*-
"""生成《确权资产税费说明》PDF（含封面，示例数据全匿名化）"""
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_JUSTIFY, TA_CENTER
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (BaseDocTemplate, Frame, PageTemplate, Paragraph,
                                Spacer, Table, TableStyle, PageBreak, NextPageTemplate, KeepTogether)

pdfmetrics.registerFont(TTFont('CN', '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', subfontIndex=0))
pdfmetrics.registerFont(TTFont('CNB', '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc', subfontIndex=0))
pdfmetrics.registerFontFamily('CN', normal='CN', bold='CNB', italic='CN', boldItalic='CNB')

NAVY = colors.HexColor('#16213e')
GOLD = colors.HexColor('#a8842c')
GREY = colors.HexColor('#5a6a8a')
LINE = colors.HexColor('#d8deea')
BG = colors.HexColor('#f4f6fa')

S = {}
S['title'] = ParagraphStyle('t', fontName='CNB', fontSize=22, leading=30, textColor=NAVY, alignment=TA_CENTER)
S['bodyh'] = ParagraphStyle('bh', fontName='CNB', fontSize=17, leading=24, textColor=NAVY, alignment=TA_CENTER, spaceAfter=2)
S['sub'] = ParagraphStyle('s', fontName='CN', fontSize=10.5, leading=18, textColor=GREY, alignment=TA_CENTER)
S['h1'] = ParagraphStyle('h1', fontName='CNB', fontSize=13.5, leading=22, textColor=NAVY, spaceBefore=14, spaceAfter=7)
S['h2'] = ParagraphStyle('h2', fontName='CNB', fontSize=11, leading=19, textColor=GOLD, spaceBefore=8, spaceAfter=4)
S['p'] = ParagraphStyle('p', fontName='CN', fontSize=9.6, leading=16.5, textColor=colors.HexColor('#22272e'),
                        alignment=TA_JUSTIFY, spaceAfter=5, wordWrap='CJK')
S['pl'] = ParagraphStyle('pl', fontName='CN', fontSize=9.6, leading=16.5, textColor=colors.HexColor('#22272e'),
                         alignment=0, spaceAfter=5, wordWrap='CJK')
S['quote'] = ParagraphStyle('q', fontName='CN', fontSize=9.2, leading=16, textColor=colors.HexColor('#333c4a'),
                            leftIndent=10, rightIndent=6, spaceBefore=3, spaceAfter=6, wordWrap='CJK',
                            borderPadding=(6, 8, 6, 8), backColor=colors.HexColor('#f7f9fc'),
                            borderColor=LINE, borderWidth=0.6)
S['note'] = ParagraphStyle('n', fontName='CN', fontSize=8.4, leading=14, textColor=GREY, wordWrap='CJK')
S['warn'] = ParagraphStyle('w', fontName='CN', fontSize=9, leading=15.5, textColor=colors.HexColor('#7b2d26'),
                           leftIndent=10, rightIndent=6, spaceBefore=4, spaceAfter=6, wordWrap='CJK',
                           borderPadding=(8, 9, 8, 9), backColor=colors.HexColor('#fdf5f4'),
                           borderColor=colors.HexColor('#e8c4c0'), borderWidth=0.7)
S['cell'] = ParagraphStyle('c', fontName='CN', fontSize=8.8, leading=14, textColor=colors.HexColor('#22272e'), wordWrap='CJK')
S['cellb'] = ParagraphStyle('cb', fontName='CNB', fontSize=8.8, leading=14, textColor=NAVY, wordWrap='CJK')
S['cellh'] = ParagraphStyle('ch', fontName='CNB', fontSize=8.8, leading=14, textColor=colors.white, wordWrap='CJK')
S['cellr'] = ParagraphStyle('cr', fontName='CN', fontSize=8.8, leading=14, alignment=2, textColor=colors.HexColor('#22272e'))
# 封面样式
S['cv1'] = ParagraphStyle('cv1', fontName='CN', fontSize=10, leading=18, textColor=colors.HexColor('#c8d2e4'))
S['cv2'] = ParagraphStyle('cv2', fontName='CNB', fontSize=29, leading=40, textColor=colors.white)
S['cv3'] = ParagraphStyle('cv3', fontName='CN', fontSize=11.5, leading=20, textColor=colors.HexColor('#d8c08a'))
S['cf'] = ParagraphStyle('cf', fontName='CN', fontSize=8.6, leading=15, textColor=GREY, alignment=TA_CENTER, wordWrap='CJK')

W, H = A4
MG = 18 * mm
CW = W - 2 * MG


def P(t, st='p'):
    return Paragraph(t, S[st])


def tbl(data, widths, head=True, zebra=True):
    t = Table(data, colWidths=widths, repeatRows=1 if head else 0, hAlign='LEFT')
    cmds = [('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
            ('GRID', (0, 0), (-1, -1), 0.5, LINE),
            ('TOPPADDING', (0, 0), (-1, -1), 5), ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
            ('LEFTPADDING', (0, 0), (-1, -1), 6), ('RIGHTPADDING', (0, 0), (-1, -1), 6)]
    if head:
        cmds.append(('BACKGROUND', (0, 0), (-1, 0), NAVY))
    if zebra:
        for i in range(1 if head else 0, len(data)):
            if i % 2 == 0:
                cmds.append(('BACKGROUND', (0, i), (-1, i), BG))
    t.setStyle(TableStyle(cmds))
    return t


def hv(v):
    return Paragraph(v, S['cellh'])


def cv(v, b=False, r=False):
    return Paragraph(v, S['cellr'] if r else (S['cellb'] if b else S['cell']))


story = []

# ================= 封面 =================
info = Table([[cv('文件编号', b=True), cv('QQS-TAX-2026-01'), cv('版　　本', b=True), cv('V1.0')],
              [cv('出具日期', b=True), cv('2026 年 12 月 23 日'), cv('适用对象', b=True), cv('已确权持币人')],
              [cv('结算代币', b=True), cv('USDT（TRC20 · TRON 主网）'), cv('计价单位', b=True), cv('USDT（六位小数）')]],
             colWidths=[CW * 0.15, CW * 0.35, CW * 0.15, CW * 0.35])
info.setStyle(TableStyle([('GRID', (0, 0), (-1, -1), 0.5, LINE),
                          ('BACKGROUND', (0, 0), (0, -1), BG), ('BACKGROUND', (2, 0), (2, -1), BG),
                          ('TOPPADDING', (0, 0), (-1, -1), 7), ('BOTTOMPADDING', (0, 0), (-1, -1), 7),
                          ('LEFTPADDING', (0, 0), (-1, -1), 8), ('VALIGN', (0, 0), (-1, -1), 'MIDDLE')]))

toc = Table([[cv('一　适用范围与计税基础'), cv('二　税率分档')],
             [cv('三　计算示例'), cv('四　相关法律法规依据')],
             [cv('五　完税凭证与审核要求'), cv('六　常见疑问与答复口径')],
             [cv('七　口径说明与免责声明'), cv('八　法规出处')]],
            colWidths=[CW * 0.5, CW * 0.5])
toc.setStyle(TableStyle([('TOPPADDING', (0, 0), (-1, -1), 6), ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
                         ('LEFTPADDING', (0, 0), (-1, -1), 2), ('RIGHTPADDING', (0, 0), (-1, -1), 2),
                         ('LINEBELOW', (0, 0), (-1, -2), 0.4, colors.HexColor('#eef1f6')),
                         ('LINEABOVE', (0, 0), (-1, 0), 0.6, colors.HexColor('#d8deea')),
                         ('VALIGN', (0, 0), (-1, -1), 'MIDDLE')]))

story += [Spacer(1, 96 * mm), info, Spacer(1, 13 * mm), P('本说明包含', 'h2'), toc,
          Spacer(1, 70 * mm),
          P('本说明用于向确权人说明计费口径与制度依据，不构成税务、法律或投资建议。', 'cf'),
          P('司法公正确权平台', 'cf'),
          NextPageTemplate('body'), PageBreak()]

# ================= 正文 =================
story.append(Spacer(1, 2))
story.append(P('确权资产税费说明', 'bodyh'))
story.append(P('司法公正确权 · TRON 主网 USDT（确权结算）', 'sub'))
story.append(Spacer(1, 4))

story.append(P('一、适用范围与计税基础', 'h1'))
story.append(P('本说明适用于已在本平台完成确权的自然人或机构持币人，用于核算其确权资产的应缴税费。计税基础如下：'))
story.append(tbl([[hv('项目'), hv('定义与计算式')],
                  [cv('计税资产'), cv('该确权人名下链上确权资产数量（USDT），以链上记录为准')],
                  [cv('确权盈利'), cv('计税资产 × 15%')],
                  [cv('应缴税费'), cv('确权盈利 × 适用税率 - 可抵免税额')],
                  [cv('汇率参考'), cv('页面展示的人民币金额按 USDT/CNY 实时汇率折算，仅供阅读参考，不构成结算依据')]],
                 [CW * 0.22, CW * 0.78]))
story.append(P('说明：确权盈利为本平台用于确定计费基数的内部核算口径，取计税资产的 15%，不对应任何会计准则下的利润或应纳税所得额概念。', 'note'))

story.append(P('二、税率分档', 'h1'))
story.append(P('本平台按确权人的税务居民身份及境外完税情况，分三档计费：'))
story.append(tbl([[hv('档位'), hv('适用对象'), hv('计算口径'), hv('实缴比例')],
                  [cv('A', b=True), cv('中国大陆居民，未提供境外完税凭证'), cv('确权盈利 × 3%'), cv('盈利的 3%', r=True)],
                  [cv('B', b=True), cv('港澳台及海外，未提供境外完税凭证'), cv('确权盈利 × 3% - 外税抵扣（盈利 × 1.5%）'), cv('盈利的 1.5%', r=True)],
                  [cv('C', b=True), cv('已在香港完税，并提交完税凭证'), cv('合计应负 = 盈利 × 1.0%；其中香港已缴 0.8% 全额抵免，境内补缴盈利 × 0.2%'), cv('已缴 0.8%<br/>补缴 0.2%', r=True)]],
                 [CW * 0.09, CW * 0.30, CW * 0.43, CW * 0.18]))
story.append(P('C 档的计算展开：合计应负税率 1.0% ＝ 香港已缴纳 0.8% ＋ 境内应补缴 0.2%。境外已缴部分凭完税凭证全额抵免，境内仅就差额部分补缴，不重复征收。', 'pl'))
story.append(P('梯度关系：A 档 3% ＞ B 档 1.5% ＞ C 档 1.0%。提供境外完税凭证的档位实缴比例最低，以体现避免重复征税的原则。', 'note'))

story.append(P('三、计算示例', 'h1'))
story.append(P('以下为匿名示例，仅用于说明计算方式，不代表任何特定确权人的实际资产或应纳税额。设计税资产为 1,000,000.00 USDT，确权盈利为 150,000.00 USDT（1,000,000.00 × 15%），三档对比如下：'))
story.append(tbl([[hv('档位'), hv('合计应负'), hv('已抵免/已缴纳'), hv('本次应缴')],
                  [cv('A 中国大陆'), cv('4,500.00', r=True), cv('—', r=True), cv('4,500.00', r=True)],
                  [cv('B 港澳台及海外（无凭证）'), cv('2,250.00', r=True), cv('2,250.00', r=True), cv('2,250.00', r=True)],
                  [cv('C 已在香港完税（有凭证）'), cv('1,500.00', r=True), cv('1,200.00', r=True), cv('300.00', r=True)]],
                 [CW * 0.34, CW * 0.22, CW * 0.24, CW * 0.20]))
story.append(Spacer(1, 4))
story.append(KeepTogether([P('C 档逐步计算（同一示例）：', 'pl'),
                           tbl([[hv('步骤'), hv('计算式'), hv('金额（USDT）')],
                  [cv('1　计税资产'), cv('—'), cv('1,000,000.00', r=True)],
                  [cv('2　确权盈利'), cv('1,000,000.00 × 15%'), cv('150,000.00', r=True)],
                  [cv('3　合计应负（1.0%）'), cv('150,000.00 × 1.0%'), cv('1,500.00', r=True)],
                  [cv('4　减：香港已缴（0.8%）'), cv('150,000.00 × 0.8%'), cv('-1,200.00', r=True)],
                  [cv('5　境内应补缴（0.2%）'), cv('150,000.00 × 0.2%'), cv('300.00', r=True)]],
                 [CW * 0.30, CW * 0.44, CW * 0.26])]))
story.append(P('实际核算时，计税资产以链上确权记录为准，由系统按名单或链上余额确定，逐笔计算并保留六位小数。', 'note'))

story.append(P('四、相关法律法规依据', 'h1'))
story.append(P('下列条文为中华人民共和国及香港特别行政区现行有效的公开法规，用于说明「财产转让所得课税」与「境外已缴所得税抵免」两项制度依据。本平台各档比例与下述法定税率并不相同，具体差异见第七节。', 'p'))

story.append(P('4.1　内地：财产转让所得适用 20% 比例税率', 'h2'))
story.append(P('《中华人民共和国个人所得税法》第三条：', 'p'))
story.append(P('「个人所得税的税率：……（三）利息、股息、红利所得，财产租赁所得，<b>财产转让所得</b>和偶然所得，适用比例税率，税率为<b>百分之二十</b>。」', 'quote'))
story.append(P('出处：中国人大网，2019 年 5 月 21 日发布。该条确立了财产转让所得按 20% 比例税率课征的基本规则。', 'note'))

story.append(P('4.2　内地：境外已缴所得税可在抵免限额内抵免', 'h2'))
story.append(P('《中华人民共和国个人所得税法》第一条、第七条：', 'p'))
story.append(P('「第一条　在中国境内有住所，或者无住所而一个纳税年度内在中国境内居住累计满一百八十三天的个人，为居民个人。居民个人从中国境内和境外取得的所得，依照本法规定缴纳个人所得税。」', 'quote'))
story.append(P('「第七条　居民个人从中国境外取得的所得，可以从其应纳税额中抵免已在境外缴纳的个人所得税税额，但抵免额不得超过该纳税人境外所得依照本法规定计算的应纳税额。」', 'quote'))
story.append(P('《财政部 税务总局关于境外所得有关个人所得税政策的公告》（财政部 税务总局公告 2020 年第 3 号）第三条：', 'p'))
story.append(P('「居民个人在一个纳税年度内来源于中国境外的所得，<b>依照所得来源国家（地区）税收法律规定在中国境外已缴纳的所得税税额，允许在抵免限额内从其该纳税年度应纳税额中抵免</b>。……'
               '（三）来源于一国（地区）其他分类所得的抵免限额＝该国（地区）的其他分类所得依照本公告第二条规定计算的应纳税额；（四）来源于一国（地区）所得的抵免限额＝来源于该国（地区）综合所得抵免限额＋来源于该国（地区）经营所得抵免限额＋来源于该国（地区）其他分类所得抵免限额。」', 'quote'))
story.append(P('出处：财政部官网、国家税务总局 12366 纳税服务平台。该条是 C 档「境外已缴全额抵免、境内仅补差额」的直接制度依据，同时也是要求提交境外完税凭证的原因——抵免以实际缴纳且可举证为前提。', 'note'))

story.append(P('4.3　香港：利得税两级制与薪俸税标准税率', 'h2'))
story.append(P('香港《税务条例》（第 112 章）附表 8 及两级制安排，现行税率如下：', 'p'))
story.append(tbl([[hv('税种'), hv('适用对象'), hv('税率')],
                  [cv('利得税（两级制）'), cv('法团'), cv('首 200 万港元应评税利润 8.25%；超过部分 16.5%')],
                  [cv('利得税（两级制）'), cv('非法团业务（合伙、独资）'), cv('首 200 万港元应评税利润 7.5%；超过部分 15%')],
                  [cv('薪俸税'), cv('个人入息'), cv('标准税率 15%，或按累进税率计算，取较低者')]],
                 [CW * 0.24, CW * 0.30, CW * 0.46]))
story.append(P('出处：香港特区政府一站通（gov.hk）利得税税率页、香港税务局（ird.gov.hk）「利得税两级制」问答。', 'note'))

story.append(P('4.4　内地与香港：消除双重征税安排', 'h2'))
story.append(P('《内地和香港特别行政区关于对所得避免双重征税和防止偷漏税的安排》第二十一条：', 'p'))
story.append(P('「一、在内地，消除双重征税如下：内地居民从香港特别行政区取得的所得，<b>按照本安排规定在香港特别行政区缴纳的税额，允许在对该居民征收的内地税收中抵免</b>。但是，抵免额不应超过对该项所得按照内地税法和规章计算的内地税收数额。」', 'quote'))
story.append(P('出处：国家税务总局政策法规库、香港税务局公布的安排文本。该条确立了「境外已缴税额抵免、且不超过按内地税法计算的税额」这一上限原则。', 'note'))
story.append(P('就本平台 C 档而言：合计 1.0% 的应负水平低于按 20% 计算的法定税额，因此香港已缴的 0.8% 处于抵免限额之内，可全额抵免，境内仅就剩余 0.2% 补缴。', 'pl'))

story.append(P('五、完税凭证与审核要求', 'h1'))
story.append(tbl([[hv('要求项'), hv('具体内容')],
                  [cv('凭证形式'), cv('香港税务局出具的完税证明、评税通知书或缴款收据，须能显示纳税人、税种、税额')],
                  [cv('金额对应'), cv('凭证所载税额与按 0.8% 口径计算的金额相符或可解释差异原因')],
                  [cv('身份一致'), cv('凭证上的纳税人须与确权人一致，持币地址须与名单登记一致')],
                  [cv('上链存证'), cv('凭证文件的 SHA-256 计算后写入链上存证合约，哈希不可重复使用')],
                  [cv('交税交易'), cv('境内补缴部分的交易哈希须为 TRON 主网 USDT 转账、收款地址为指定税费地址，多笔可累计')],
                  [cv('不予受理'), cv('凭证缺失、金额不符、哈希重复使用、交易未成功或收款地址不符，均不予受理')]],
                 [CW * 0.20, CW * 0.80]))

story.append(P('六、常见疑问与答复口径', 'h1'))
story.append(P('6.1　在香港已经完税，为什么还要向内地缴纳？', 'h2'))
story.append(P('核心结论：不是「再征一遍」，而是「抵免后补差额」。内地与香港是两个独立税区，各自的征税原则不同，同一笔所得可能被双方同时主张征税权；国际通行做法不是相互豁免，而是境外税收抵免。'))
story.append(tbl([[hv('比较项'), hv('中国内地'), hv('中国香港')],
                  [cv('征税原则'), cv('属人原则：居民个人全球所得均须申报'), cv('属地原则：仅对源自香港的利润征税')],
                  [cv('法定税率'), cv('财产转让所得 20%（比例税率）'), cv('利得税 8.25%／16.5%；薪俸税标准税率 15%')],
                  [cv('衔接规则'), cv('境外已缴税额可抵免，但不超过按内地税法计算的应纳税额'), cv('按内地与香港税收安排处理双重征税')]],
                 [CW * 0.18, CW * 0.44, CW * 0.38]))
story.append(Spacer(1, 3))
story.append(KeepTogether([
    P('抵免计算式：', 'pl'),
    P('境内应纳税额 ＝ 按内地口径计算的应纳税额 - 境外已缴税额（不超过抵免限额）', 'quote'),
    P('抵免的对象是「税」，不是「所得」。香港实际缴纳多少，就用多少去抵；抵完尚有余额的部分，才需补缴。', 'pl')]))

story.append(P('6.2　什么情况下抵完仍有余额', 'h2'))
story.append(tbl([[hv('情形'), hv('香港实缴'), hv('内地处理结果')],
                  [cv('香港税率低于内地税率'), cv('较少'), cv('差额部分需补缴（抵免不足）')],
                  [cv('香港对该笔所得免税（离岸豁免、资本性收益不课税等）'), cv('零'), cv('无税可抵，按内地税率全额计征')],
                  [cv('香港税率高于内地税率'), cv('较多'), cv('抵免至限额，超出部分一般不在当期退还，可按规定结转')]],
                 [CW * 0.42, CW * 0.14, CW * 0.44]))
story.append(P('正因如此，完税凭证是抵免的前提：无法证明「已实际缴纳」，抵免就无从主张，只能按全额计算。', 'note'))

story.append(P('6.3　对外答复话术（可直接使用）', 'h2'))
story.append(Paragraph('「香港和内地是两个独立税区，各自有征税权。为避免同一笔所得被征两次，法律规定了<b>境外税收抵免</b>：'
                       '你在香港实际缴纳的所得税，可以在内地应纳税额中抵免；抵免后如果还有差额，才需要补缴。'
                       '因此我们要求的不是重复征税，而是<b>差额部分</b>。请提供香港税务局出具的完税证明，我们据此核算可抵免金额——'
                       '没有凭证就无法证明已缴，只能按全额计算。」', S['quote']))
story.append(P('缩短版：「香港已缴的税可在内地抵免，我们只收抵免后的差额；请提供完税证明，无凭证则无法抵免。」', 'pl'))
story.append(Paragraph('口径提示：上述话术在法理层面成立，依据为《个人所得税法》第七条、财政部 税务总局公告 2020 年第 3 号第三条及内地与香港税收安排第二十一条。'
                       '但本平台 1.0%（已缴 0.8% ＋ 补缴 0.2%）为平台结算口径，与按法定税率计算的应纳税额不同，'
                       '对外表述时不应将平台费率称为税务机关核定的应纳税额，详见第七节。', S['warn']))

story.append(P('七、口径说明与免责声明', 'h1'))
story.append(Paragraph('<b>1. 比例性质。</b>本说明中的 3%、1.5%、1.0%（含香港已缴 0.8% 与境内补缴 0.2%）均为本平台确权结算的内部计费口径，'
                       '<b>不是</b>任何国家或地区税法规定的法定税率，也不等同于按法定税率计算的应纳税额。内地财产转让所得法定税率为 20%，香港利得税为 8.25%／16.5%，均与本平台口径不同。', S['warn']))
story.append(Paragraph('<b>2. 法条用途。</b>第四节所列条文仅用于说明「境外已缴所得税可在限额内抵免」这一原则的制度来源，'
                       '不构成本平台比例系依上述条文计算得出的表述，也不表示本平台计费结果可替代依法申报的应纳税额。', S['warn']))
story.append(Paragraph('<b>3. 纳税义务。</b>确权人依法自行申报纳税的义务不因向本平台缴纳上述费用而免除或转移。'
                       '具体应税所得认定、适用税率、抵免计算与申报程序，以主管税务机关的认定为准。', S['warn']))
story.append(P('4. 建议确权人就自身税务居民身份认定、境外所得申报与抵免事宜，咨询具备资质的税务专业人士。', 'p'))
story.append(P('5. 本说明所引法条以发布之日有效的文本为准；如相关法规修订，以修订后的文本为准。', 'p'))
story.append(P('6. 本说明所载示例均为匿名化演示数据，不涉及任何特定确权人的姓名、地址或资产金额。', 'p'))

story.append(P('八、法规出处', 'h1'))
srcs = [
    ('《中华人民共和国个人所得税法》第一条、第三条、第七条', '中国人大网　http://www.npc.gov.cn/npc/c2/c30834/201905/t20190521_281591.html'),
    ('《关于境外所得有关个人所得税政策的公告》（2020 年第 3 号）', '财政部　https://www.mof.gov.cn/zcsjtsgb/gfxwj/202001/t20200117_3583734.htm'),
    ('香港利得税税率（两级制）', '香港政府一站通　https://www.gov.hk/tc/residents/taxes/taxfiling/taxrates/profitsrates.htm'),
    ('香港税务局：利得税两级制', 'https://www.ird.gov.hk/chs/faq/2tr.htm'),
    ('《内地和香港特别行政区关于对所得避免双重征税和防止偷漏税的安排》第二十一条', '国家税务总局政策法规库　https://fgk.chinatax.gov.cn/zcfgk/c102424/c5217623/content.html'),
]
srows = [[hv('文件'), hv('发布/查询渠道')]]
for a, b in srcs:
    srows.append([cv(a), cv(b)])
story.append(tbl(srows, [CW * 0.40, CW * 0.60]))
story.append(Spacer(1, 10))
story.append(P('本说明由司法公正确权平台出具，用于向确权人说明计费口径与制度依据，不构成税务、法律或投资建议。', 'note'))


def footer(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.5)
    canvas.line(MG, 13 * mm, W - MG, 13 * mm)
    canvas.setFont('CN', 7.8)
    canvas.setFillColor(GREY)
    canvas.drawString(MG, 8.5 * mm, '司法公正确权 · 确权资产税费说明　QQS-TAX-2026-01')
    canvas.drawRightString(W - MG, 8.5 * mm, '第 %d 页' % max(1, doc.page - 1))
    canvas.restoreState()


def cover_page(c, d):
    """封面顶部整宽横幅，直接绘制在画布上"""
    c.saveState()
    bh = 108 * mm
    c.setFillColor(NAVY)
    c.rect(0, H - bh, W, bh, stroke=0, fill=1)
    c.setFillColor(GOLD)
    c.rect(0, H - bh, W, 1.6 * mm, stroke=0, fill=1)
    c.setFillColor(colors.HexColor('#b9c4d8'))
    c.setFont('CN', 10)
    c.drawString(MG, H - 30 * mm, '司法公正确权 · 确权结算平台')
    c.setFillColor(colors.white)
    c.setFont('CNB', 30)
    c.drawString(MG, H - 55 * mm, '确权资产税费说明')
    c.setFillColor(colors.HexColor('#d8c08a'))
    c.setFont('CN', 11.5)
    c.drawString(MG, H - 69 * mm, 'TRON 主网 · USDT（确权结算）')
    c.setFillColor(colors.HexColor('#b9c4d8'))
    c.setFont('CN', 10)
    c.drawString(MG, H - 81 * mm, '计费口径 · 法规依据 · 答复口径')
    c.setStrokeColor(GOLD)
    c.setLineWidth(1.4)
    c.line(MG, H - 89 * mm, MG + 38 * mm, H - 89 * mm)
    c.restoreState()


doc = BaseDocTemplate('/workspace/司法公正确权_税费说明.pdf', pagesize=A4,
                      leftMargin=MG, rightMargin=MG, topMargin=16 * mm, bottomMargin=18 * mm,
                      title='确权资产税费说明', author='司法公正确权平台', subject='确权资产税费计费口径与法规依据')
frame = Frame(MG, 18 * mm, CW, H - 34 * mm, id='f')
frame_cover = Frame(MG, 12 * mm, CW, H - 24 * mm, id='fc')
doc.addPageTemplates([PageTemplate(id='cover', frames=[frame_cover], onPage=cover_page),
                      PageTemplate(id='body', frames=[frame], onPage=footer)])
doc.build(story)
print('PDF 生成完成')
