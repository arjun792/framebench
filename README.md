# Frame Desk

Frame Desk is a bench tool for a framing shop. Add the customer’s picture, choose a mount width in inches, and put it in a frame before you cut the mat.

- **Pictures** are the prints a customer brings in.
- **Mounts** are the border between the picture and the frame. Stock as many colours and textures as you like, and set the width (½″, 1″, 1½″, 2″, or any custom size).
- **Frames** are a moulding sample, or a straight-on photo of a whole frame. A moulding sample is erased to a cutout of only the frame, saved as a PNG, then that moulding is mitred around the picture. A corner or a short glimpse can also be sent to Gemini’s image model (Nano Banana), which builds one clean finished frame of that moulding: continuous wood, a thin fillet, and closed mitres. The customer picture is not sent. Until an image key is added, the sample itself is drawn as one continuous length and mitred locally. A whole frame is fitted inside the opening. Drag the corners if that edge is off.
- **Suggest a fit** picks a frame and mount from the picture’s colours. It runs in the browser.
- The **outside size** is the picture plus the mount and the frame face, each added once per side. A liner sits inside the mount and does not change that size.

Pictures stay in this browser on this device. They are not uploaded. A photographed frame sample is sent only when making a finished frame from that sample. Export the library if you want a private backup file. The image key is `GEMINI_API_KEY`, read on the server. Add it under Apps, App Secrets. Create the key in Google AI Studio for Gemini image generation.

## Run it locally

```bash
npm install
npm test
npm run dev
```

Open the address Next prints. `npm run build` typechecks and builds the app. `npm start` serves it.

## Phone app

`release/FrameDesk.apk` is the Android app. Send that file to a phone, open it, and allow the install if the phone asks. The app runs on the phone. Pictures stay on that phone. The file does not contain an image key. On the phone, open **This phone** and save a Google AI Studio key to make a finished frame. The key is stored in the phone’s keystore.
