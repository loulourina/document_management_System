import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { api } from "../utils/api"

export default function RegisterPage() {
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "user"
  })

  const navigate = useNavigate()

  async function handleSubmit(e) {
    e.preventDefault()
    try {
      await api.auth.register(
        form.name,
        form.email,
        form.password,
        form.role
      )
      navigate("/login")
    } catch (err) {
      alert(err.message)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <input placeholder="Name"
        onChange={e => setForm({ ...form, name: e.target.value })} />

      <input placeholder="Email"
        onChange={e => setForm({ ...form, email: e.target.value })} />

      <input type="password" placeholder="Password"
        onChange={e => setForm({ ...form, password: e.target.value })} />

      <select onChange={e => setForm({ ...form, role: e.target.value })}>
        <option value="user">User</option>
        <option value="admin">Admin</option>
      </select>

      <button type="submit">Register</button>
    </form>
  )
}