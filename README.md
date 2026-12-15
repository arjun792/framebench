# Frame Desk

Frame Desk is a bench tool for a framing shop. Add the customer’s picture, choose a mount width in inches, and put it in a frame before you cut the mat.

- **Pictures** are the prints a customer brings in.
- **Mounts** are the border between the picture and the frame. Stock as many colours and textures as you like, and set the width (½″, 1″, 1½″, 2″, or any custom size).
- **Frames** are either a moulding sample wrapped around the picture, or a straight-on photo of a whole frame. For a photo, the opening is found on this device and the picture is fitted inside. Drag the corners if the edge is off.
- **Suggest a fit** picks a frame and mount from the picture’s colours. It runs in the browser.
- The **outside size** is the picture plus the mount and the frame face, each added once per side. A liner sits inside the mount and does not change that size.

Pictures, frames, mounts, and saved jobs stay in this browser on this device. They are not uploaded. Export the library if you want a private backup file.

## Run it locally

```bash
npm install
npm test
npm run dev
```

Open the address Vite prints. `npm run build` typechecks and writes the production site to `dist`.
