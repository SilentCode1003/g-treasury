const express = require('express')

const reportImagesRouter = express.Router()
const IMAGE_URL_PATTERN =
  /^https:\/\/gbucket-api\.5lsolutions\.com\/uploads\/SERVICE_LINK\/TICKETS\/[\w.-]+\.(?:jpe?g|png|webp)$/i
const MAX_IMAGE_SIZE = 15 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

reportImagesRouter.get('/proxy', async (req, res) => {
  const imageUrl = req.query.url

  if (typeof imageUrl !== 'string' || !IMAGE_URL_PATTERN.test(imageUrl)) {
    return res.status(400).json({
      success: false,
      message: 'A supported report image URL is required.',
    })
  }

  try {
    const response = await fetch(imageUrl, { redirect: 'error' })
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    const contentLength = Number(response.headers.get('content-length'))

    if (!response.ok || !ALLOWED_IMAGE_TYPES.has(contentType)) {
      return res.status(502).json({
        success: false,
        message: 'Unable to retrieve the report image.',
      })
    }

    if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_SIZE) {
      return res.status(413).json({
        success: false,
        message: 'The report image is too large to export.',
      })
    }

    const reader = response.body.getReader()
    const chunks = []
    let imageSize = 0

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      imageSize += value.byteLength
      if (imageSize > MAX_IMAGE_SIZE) {
        await reader.cancel()
        return res.status(413).json({
          success: false,
          message: 'The report image is too large to export.',
        })
      }

      chunks.push(Buffer.from(value))
    }

    const image = Buffer.concat(chunks, imageSize)
    res.set('Content-Type', contentType)
    res.set('Cache-Control', 'private, max-age=300')
    return res.status(200).send(image)
  } catch (error) {
    console.error('Error retrieving report image:', error)
    return res.status(502).json({
      success: false,
      message: 'Unable to retrieve the report image.',
    })
  }
})

module.exports = { reportImagesRouter }
