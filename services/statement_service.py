from io import BytesIO
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas
from reportlab.lib import colors

def create_statement_pdf(customer_name, account, transactions):
    buffer = BytesIO()
    c = canvas.Canvas(buffer, pagesize=letter)
    width, height = letter
    c.setFillColor(colors.HexColor("#101b33"))
    c.rect(0, height-105, width, 105, fill=1, stroke=0)
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 20)
    c.drawString(45, height-48, "SMART VOICE BANKING")
    c.setFont("Helvetica", 10)
    c.drawString(45, height-68, "DEMO ACCOUNT STATEMENT — NOT A REAL BANK DOCUMENT")
    c.setFillColor(colors.black)
    c.setFont("Helvetica-Bold", 12)
    c.drawString(45, height-135, f"Customer: {customer_name}")
    c.setFont("Helvetica", 10)
    c.drawString(45, height-153, f"Account: {account['account_number']}")
    c.drawString(45, height-170, f"Current demo balance: INR {account['balance']:,.2f}")
    y = height - 210
    c.setFont("Helvetica-Bold", 9)
    c.drawString(45, y, "Date")
    c.drawString(130, y, "Type")
    c.drawString(235, y, "Description")
    c.drawRightString(490, y, "Amount (INR)")
    c.line(45, y-5, 520, y-5)
    y -= 22
    for tx in transactions:
        if y < 55:
            c.showPage()
            y = height - 50
            c.setFont("Helvetica-Bold", 9)
            c.drawString(45, y, "Date")
            c.drawString(130, y, "Type")
            c.drawString(235, y, "Description")
            c.drawRightString(490, y, "Amount (INR)")
            c.line(45, y-5, 520, y-5)
            y -= 22
        c.setFont("Helvetica", 8)
        c.drawString(45, y, str(tx["created_at"])[:16])
        c.drawString(130, y, str(tx["type"])[:14])
        c.drawString(235, y, str(tx["description"])[:42])
        c.drawRightString(490, y, f"{tx['amount']:,.2f}")
        y -= 16
    c.setFont("Helvetica-Oblique", 8)
    c.drawString(45, 30, "Educational demonstration only. No real funds or bank rails are connected.")
    c.save()
    return buffer.getvalue()
