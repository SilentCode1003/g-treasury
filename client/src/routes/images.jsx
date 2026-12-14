import { createFileRoute, redirect } from '@tanstack/react-router'
import Images from '../pages/images/Images'

export const Route = createFileRoute('/images')({
  beforeLoad: async () => {
    const user = JSON.parse(localStorage.getItem('user'))

    if (!user) {
      throw redirect({ to: '/' })
    }
  },
  component: Images,
})

export default Images
