# Generates the sample PDFs used in tests and demos. Run: python3 test/make-fixtures.py
from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate, Paragraph, Table, Spacer, PageBreak
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib import colors

styles = getSampleStyleSheet()

def policy(path, version, remote_days, laptop_budget):
    doc = SimpleDocTemplate(path, pagesize=A4)
    story = [
        Paragraph(f"Acme Corp Employee Handbook (version {version})", styles["Title"]),
        Paragraph("1. Working hours", styles["Heading2"]),
        Paragraph("Core hours are 10:00 to 16:00 local time. Outside core hours people "
                  "can arrange their day as they like, as long as their team knows.", styles["BodyText"]),
        Paragraph("2. Remote work", styles["Heading2"]),
        Paragraph(f"Employees may work remotely up to {remote_days} days per week. "
                  "Fully remote arrangements need written approval from a director.", styles["BodyText"]),
        PageBreak(),
        Paragraph("3. Equipment and allowances", styles["Heading2"]),
        Paragraph("The table below lists yearly allowances by level.", styles["BodyText"]),
        Spacer(1, 8),
    ]
    rows = [["Level", "Laptop budget", "Home office", "Learning budget"],
            ["Junior", f"${laptop_budget}", "$300", "$500"],
            ["Mid", f"${laptop_budget + 400}", "$400", "$1,000"],
            ["Senior", f"${laptop_budget + 800}", "$500", "$1,500"],
            ["Principal", f"${laptop_budget + 1200}", "$600", "$2,500"]]
    t = Table(rows, colWidths=[90, 110, 100, 110])
    t.setStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey)])
    story += [t, Spacer(1, 12),
              Paragraph("4. Expenses", styles["Heading2"]),
              Paragraph("Claims must be filed within 30 days with a receipt.", styles["BodyText"])]
    doc.build(story)

policy("test/fixtures/handbook-v1.pdf", 1, 2, 1200)
policy("test/fixtures/handbook-v2.pdf", 2, 3, 1500)
