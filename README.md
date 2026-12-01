# DeepFake Detective

Local web app that estimates whether a still image is a real photograph or AI-generated. Flask serves the page, and a pretrained Hugging Face classifier performs the analysis on your computer.

A result is a probabilistic model score. It does not prove that an image is authentic or synthetic.

## Model

| Item | Value |
| --- | --- |
| Model ID | `Organika/sdxl-detector` |
| Page | https://huggingface.co/Organika/sdxl-detector |
| Architecture | Swin image classifier, 224×224 input |
| Label 0 | `artificial`, shown as **Likely AI-Generated** |
| Label 1 | `human`, shown as **Likely Real** |
| Confidence | Winning label’s softmax score, as a percentage |

The model was fine-tuned from `umm-maybe/AI-image-detector` on Wikimedia photographs paired with SDXL images. On the model card, the author reports validation accuracy of 0.981, precision of 0.995, recall of 0.953, and AUC of 0.998. Those numbers describe the author’s validation split. They are not a measured accuracy for this application.

The model card limits use to non-commercial personal or educational use.

### Limits

- It screens still images. It does not analyze video or detect face swaps specifically.
- It is aimed at photographs and SDXL-style images. Older generators such as VQGAN+CLIP, paintings, screenshots, heavy edits, and unfamiliar generators can be scored incorrectly.
- A high percentage means the model was confident in its chosen label. It is not verified proof.

## Project structure

```text
DeepFake-Detective/
|-- app.py
|-- detector.py
|-- config.py
|-- requirements.txt
|-- README.md
|-- .gitignore
|-- templates/
|   |-- index.html
|-- static/
|   |-- css/
|   |   |-- style.css
|   |-- js/
|   |   |-- script.js
|   |-- images/
|-- uploads/


## Project Screenshots

### Home Page
![Home Page](screenshots/home.png)

### AI Generated Image Detection
![AI Generated Result](screenshots/ai-result.png)

### Real Image Detection
![Real Image Result](screenshots/real-result.png)