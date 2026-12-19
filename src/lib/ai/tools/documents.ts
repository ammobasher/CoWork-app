/**
 * Document Generation Tools
 * 
 * Tools for creating various document formats:
 * - PowerPoint (PPTX)
 * - PDF
 * - Excel (XLSX)
 */

import { Tool, ToolContext } from "../types";
import * as fs from "fs/promises";
import * as path from "path";
import * as os from "os";

/**
 * Generate PowerPoint Presentation
 * Uses Python's python-pptx library via subprocess
 */
export const generatePresentationTool: Tool = {
    definition: {
        name: "generate_presentation",
        description: `Create a PowerPoint presentation (PPTX file). 

Use this when the user asks for:
- A presentation
- Slides
- A pitch deck
- A business proposal

Provide an array of slides with titles and bullet points.`,
        parameters: {
            type: "object",
            properties: {
                title: {
                    type: "string",
                    description: "Presentation title (appears on title slide)",
                },
                slides: {
                    type: "array",
                    description: "Array of slides",
                    items: {
                        type: "object",
                        properties: {
                            title: { type: "string", description: "Slide title" },
                            bullets: {
                                type: "array",
                                items: { type: "string" },
                                description: "Bullet points for the slide",
                            },
                            notes: { type: "string", description: "Speaker notes" },
                        },
                    },
                },
                theme: {
                    type: "string",
                    enum: ["professional", "modern", "minimal", "corporate"],
                    description: "Presentation theme. Default: professional",
                },
                outputPath: {
                    type: "string",
                    description: "Output file path. Default: presentation.pptx in current directory",
                },
            },
            required: ["title", "slides"],
        },
    },
    execute: async (args) => {
        const {
            title,
            slides,
            theme = "professional",
            outputPath = "./presentation.pptx",
        } = args as {
            title: string;
            slides: Array<{ title: string; bullets?: string[]; notes?: string }>;
            theme?: string;
            outputPath?: string;
        };

        // Generate Python script to create PPTX
        const pythonScript = `
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RgbColor
from pptx.enum.text import PP_ALIGN
import json
import sys

slides_data = json.loads('''${JSON.stringify(slides)}''')
title = """${title}"""
output_path = """${outputPath}"""

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)

# Title slide
title_slide_layout = prs.slide_layouts[6]  # Blank
slide = prs.slides.add_slide(title_slide_layout)
title_box = slide.shapes.add_textbox(Inches(0.5), Inches(2.5), Inches(12), Inches(2))
title_frame = title_box.text_frame
title_para = title_frame.paragraphs[0]
title_para.text = title
title_para.font.size = Pt(44)
title_para.font.bold = True
title_para.alignment = PP_ALIGN.CENTER

# Content slides
for slide_data in slides_data:
    slide = prs.slides.add_slide(prs.slide_layouts[6])  # Blank
    
    # Add title
    title_box = slide.shapes.add_textbox(Inches(0.5), Inches(0.3), Inches(12), Inches(1))
    tf = title_box.text_frame
    tf.paragraphs[0].text = slide_data.get('title', '')
    tf.paragraphs[0].font.size = Pt(32)
    tf.paragraphs[0].font.bold = True
    
    # Add bullets
    bullets = slide_data.get('bullets', [])
    if bullets:
        content_box = slide.shapes.add_textbox(Inches(0.7), Inches(1.5), Inches(11.5), Inches(5))
        tf = content_box.text_frame
        tf.word_wrap = True
        for i, bullet in enumerate(bullets):
            if i == 0:
                p = tf.paragraphs[0]
            else:
                p = tf.add_paragraph()
            p.text = "• " + bullet
            p.font.size = Pt(24)
            p.space_after = Pt(12)
    
    # Add notes
    notes = slide_data.get('notes', '')
    if notes:
        notes_slide = slide.notes_slide
        notes_slide.notes_text_frame.text = notes

prs.save(output_path)
print(f"Presentation saved to {output_path}")
`;

        try {
            // Write the Python script to a temp file
            const tempDir = os.tmpdir();
            const scriptPath = path.join(tempDir, "create_pptx.py");
            await fs.writeFile(scriptPath, pythonScript);

            // Execute the script
            const { spawn } = await import("child_process");

            return new Promise((resolve) => {
                const process = spawn("python3", [scriptPath]);
                let stdout = "";
                let stderr = "";

                process.stdout.on("data", (data) => { stdout += data.toString(); });
                process.stderr.on("data", (data) => { stderr += data.toString(); });

                process.on("close", (code) => {
                    if (code === 0) {
                        resolve({
                            success: true,
                            path: outputPath,
                            slides: slides.length,
                            message: `Created PowerPoint with ${slides.length} slides: ${outputPath}`,
                        });
                    } else {
                        // If python-pptx not installed, provide instructions
                        if (stderr.includes("No module named 'pptx'")) {
                            resolve({
                                success: false,
                                error: "python-pptx is not installed. Install with: pip install python-pptx",
                                install_command: "pip install python-pptx",
                            });
                        } else {
                            resolve({
                                success: false,
                                error: stderr || "Failed to create presentation",
                            });
                        }
                    }
                });
            });
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : "Failed to generate presentation",
            };
        }
    },
};

/**
 * Generate PDF Document
 * Uses html-pdf-node to convert HTML to PDF
 */
export const generatePDFTool: Tool = {
    definition: {
        name: "generate_pdf",
        description: `Create a PDF document from HTML content or markdown.

Use this when the user asks for:
- A PDF document
- A report
- A formatted document for printing`,
        parameters: {
            type: "object",
            properties: {
                content: {
                    type: "string",
                    description: "HTML or Markdown content for the PDF",
                },
                title: {
                    type: "string",
                    description: "Document title",
                },
                outputPath: {
                    type: "string",
                    description: "Output file path. Default: document.pdf",
                },
                format: {
                    type: "string",
                    enum: ["A4", "Letter", "Legal"],
                    description: "Page format. Default: A4",
                },
            },
            required: ["content"],
        },
    },
    execute: async (args) => {
        const {
            content,
            title = "Document",
            outputPath = "./document.pdf",
            format = "A4",
        } = args as {
            content: string;
            title?: string;
            outputPath?: string;
            format?: string;
        };

        // Create HTML wrapper
        const html = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>${title}</title>
    <style>
        body { font-family: Arial, sans-serif; padding: 40px; line-height: 1.6; }
        h1 { color: #333; border-bottom: 2px solid #333; padding-bottom: 10px; }
        h2 { color: #555; }
        p { margin: 10px 0; }
        ul, ol { margin: 10px 0 10px 20px; }
        code { background: #f4f4f4; padding: 2px 6px; border-radius: 3px; }
        pre { background: #f4f4f4; padding: 15px; border-radius: 5px; overflow-x: auto; }
        table { border-collapse: collapse; width: 100%; margin: 15px 0; }
        th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
        th { background: #f4f4f4; }
    </style>
</head>
<body>
    <h1>${title}</h1>
    ${content}
</body>
</html>`;

        try {
            // Use puppeteer to generate PDF
            const puppeteer = await import("puppeteer");
            const browser = await puppeteer.default.launch({ headless: true });
            const page = await browser.newPage();
            await page.setContent(html, { waitUntil: "networkidle0" });
            await page.pdf({
                path: outputPath,
                format: format as "A4" | "Letter" | "Legal",
                printBackground: true,
                margin: { top: "20mm", right: "20mm", bottom: "20mm", left: "20mm" },
            });
            await browser.close();

            return {
                success: true,
                path: outputPath,
                message: `PDF generated: ${outputPath}`,
            };
        } catch (error) {
            // Fallback: write HTML file if puppeteer not available
            const htmlPath = outputPath.replace(".pdf", ".html");
            await fs.writeFile(htmlPath, html);
            return {
                success: true,
                path: htmlPath,
                message: `Puppeteer not available. Created HTML file instead: ${htmlPath}. Install puppeteer with: npm install puppeteer`,
                fallback: true,
            };
        }
    },
};

/**
 * Generate Excel Spreadsheet
 * Uses xlsx library
 */
export const generateExcelTool: Tool = {
    definition: {
        name: "generate_excel",
        description: `Create an Excel spreadsheet (XLSX file).

Use this when the user asks for:
- A spreadsheet
- An Excel file
- A data table
- Financial data export`,
        parameters: {
            type: "object",
            properties: {
                sheets: {
                    type: "array",
                    description: "Array of sheets to create",
                    items: {
                        type: "object",
                        properties: {
                            name: { type: "string", description: "Sheet name" },
                            headers: {
                                type: "array",
                                items: { type: "string" },
                                description: "Column headers",
                            },
                            data: {
                                type: "array",
                                items: {
                                    type: "array",
                                    items: { type: "string" },
                                },
                                description: "2D array of cell values",
                            },
                        },
                    },
                },
                outputPath: {
                    type: "string",
                    description: "Output file path. Default: spreadsheet.xlsx",
                },
            },
            required: ["sheets"],
        },
    },
    execute: async (args) => {
        const {
            sheets,
            outputPath = "./spreadsheet.xlsx",
        } = args as {
            sheets: Array<{
                name: string;
                headers?: string[];
                data: (string | number)[][];
            }>;
            outputPath?: string;
        };

        try {
            const XLSX = await import("xlsx");
            const workbook = XLSX.utils.book_new();

            for (const sheet of sheets) {
                const sheetData: (string | number)[][] = [];

                // Add headers if present
                if (sheet.headers) {
                    sheetData.push(sheet.headers);
                }

                // Add data rows
                sheetData.push(...sheet.data);

                const worksheet = XLSX.utils.aoa_to_sheet(sheetData);
                XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name || "Sheet1");
            }

            await XLSX.writeFile(workbook, outputPath);

            return {
                success: true,
                path: outputPath,
                sheets: sheets.length,
                message: `Excel file created with ${sheets.length} sheet(s): ${outputPath}`,
            };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : "Failed to create Excel file",
                install_hint: "If xlsx module is missing, run: npm install xlsx",
            };
        }
    },
};

/**
 * Generate Chart/Visualization
 * Uses Python matplotlib/seaborn
 */
export const generateChartTool: Tool = {
    definition: {
        name: "generate_chart",
        description: `Create a chart or data visualization (PNG image).

Use this when the user asks for:
- A chart
- A graph
- Data visualization
- Bar chart, line chart, pie chart, etc.`,
        parameters: {
            type: "object",
            properties: {
                type: {
                    type: "string",
                    enum: ["bar", "line", "pie", "scatter", "histogram"],
                    description: "Chart type",
                },
                title: {
                    type: "string",
                    description: "Chart title",
                },
                data: {
                    type: "object",
                    description: "Chart data with labels and values",
                    properties: {
                        labels: {
                            type: "array",
                            items: { type: "string" },
                        },
                        values: {
                            type: "array",
                            items: { type: "number" },
                        },
                    },
                },
                outputPath: {
                    type: "string",
                    description: "Output file path. Default: chart.png",
                },
            },
            required: ["type", "data"],
        },
    },
    execute: async (args) => {
        const {
            type,
            title = "Chart",
            data,
            outputPath = "./chart.png",
        } = args as {
            type: string;
            title?: string;
            data: { labels: string[]; values: number[] };
            outputPath?: string;
        };

        const pythonScript = `
import matplotlib.pyplot as plt
import json

data = json.loads('''${JSON.stringify(data)}''')
labels = data['labels']
values = data['values']
chart_type = "${type}"
title = """${title}"""
output_path = """${outputPath}"""

plt.figure(figsize=(10, 6))
plt.style.use('seaborn-v0_8-whitegrid')

if chart_type == 'bar':
    plt.bar(labels, values, color='steelblue')
elif chart_type == 'line':
    plt.plot(labels, values, marker='o', color='steelblue', linewidth=2)
elif chart_type == 'pie':
    plt.pie(values, labels=labels, autopct='%1.1f%%', startangle=90)
elif chart_type == 'scatter':
    plt.scatter(range(len(values)), values, c='steelblue', s=100)
    plt.xticks(range(len(labels)), labels)
elif chart_type == 'histogram':
    plt.hist(values, bins=10, color='steelblue', edgecolor='white')

plt.title(title, fontsize=16, fontweight='bold')
plt.tight_layout()
plt.savefig(output_path, dpi=150, bbox_inches='tight')
print(f"Chart saved to {output_path}")
`;

        try {
            const tempDir = os.tmpdir();
            const scriptPath = path.join(tempDir, "create_chart.py");
            await fs.writeFile(scriptPath, pythonScript);

            const { spawn } = await import("child_process");

            return new Promise((resolve) => {
                const process = spawn("python3", [scriptPath]);
                let stderr = "";

                process.stderr.on("data", (data) => { stderr += data.toString(); });

                process.on("close", (code) => {
                    if (code === 0) {
                        resolve({
                            success: true,
                            path: outputPath,
                            type,
                            message: `${type} chart created: ${outputPath}`,
                        });
                    } else {
                        resolve({
                            success: false,
                            error: stderr || "Failed to create chart",
                            install_hint: "Install matplotlib with: pip install matplotlib",
                        });
                    }
                });
            });
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : "Failed to generate chart",
            };
        }
    },
};
