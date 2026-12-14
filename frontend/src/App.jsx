import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ProtectedRoute, RequireRole } from './components/ProtectedRoute'
import Layout from './components/Layout'
import Inicio from './pages/Inicio'
import Login from './pages/Login'
import Usuarios from './pages/Usuarios'
import IdentidadPrestatarioPage from './pages/identidad/IdentidadPrestatarioPage'
import EmpresaPage from './pages/empresa/EmpresaPage'
import ConsultaPage from './pages/consulta/ConsultaPage'
import DesembolsosPage from './pages/desembolsos/DesembolsosPage'
import CobranzasPage from './pages/cobranzas/CobranzasPage'
import ComprobantePage from './pages/documentos/ComprobantePage'
import ContratoPage from './pages/documentos/ContratoPage'
import MoraPage from './pages/mora/MoraPage'
import AuditoriaPage from './pages/auditoria/AuditoriaPage'
import CajaPage from './pages/caja/CajaPage'
import ReposicionesPage from './pages/caja/ReposicionesPage'
import ConfiguracionPage from './pages/configuracion/ConfiguracionPage'
import './App.css'
import './tema.css'

function CarteraARedireccion() {
  const { search } = useLocation()
  return <Navigate to={{ pathname: '/inicio', search }} replace />
}

function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route element={<ProtectedRoute />}>
        <Route element={<Layout />}>
          {/* Al entrar se muestra Inicio, con la tabla de cuotas por cobrar. */}
          <Route index element={<Navigate to="/inicio" replace />} />
          <Route path="/inicio" element={<Inicio />} />
          <Route path="/identidad" element={<IdentidadPrestatarioPage />} />
          <Route path="/empresa" element={<EmpresaPage />} />
          <Route path="/consulta" element={<ConsultaPage />} />
          <Route path="/caja" element={<RequireRole roles={['SUPERVISOR_FINANCIERO']}><CajaPage /></RequireRole>} />
          <Route path="/reposiciones" element={<RequireRole roles={['ADMIN', 'SUPERVISOR_FINANCIERO']}><ReposicionesPage /></RequireRole>} />
          <Route
            path="/desembolsos"
            element={
              <RequireRole roles={['ADMIN', 'SUPERVISOR_FINANCIERO']}>
                <DesembolsosPage />
              </RequireRole>
            }
          />
          <Route
            path="/cobranzas"
            element={
              <RequireRole roles={['ADMIN', 'SUPERVISOR_FINANCIERO']}>
                <CobranzasPage />
              </RequireRole>
            }
          />
          <Route
            path="/cobranzas/registrar"
            element={
              <RequireRole roles={['ADMIN', 'SUPERVISOR_FINANCIERO']}>
                <CobranzasPage registro />
              </RequireRole>
            }
          />
          {/* Cartera se fusionó con la búsqueda de Inicio; se conservan los enlaces viejos con su ?q=. */}
          <Route path="/cartera" element={<CarteraARedireccion />} />
          <Route
            path="/comprobantes/:pagoId"
            element={
              <RequireRole roles={['ADMIN', 'SUPERVISOR_FINANCIERO']}>
                <ComprobantePage />
              </RequireRole>
            }
          />
          <Route
            path="/contratos/:prestamoId"
            element={
              <RequireRole roles={['ADMIN', 'SUPERVISOR_FINANCIERO']}>
                <ContratoPage />
              </RequireRole>
            }
          />
          <Route
            path="/mora"
            element={
              <RequireRole roles={['ADMIN', 'SUPERVISOR_FINANCIERO']}>
                <MoraPage />
              </RequireRole>
            }
          />
          <Route path="/auditoria" element={<RequireRole roles={['ADMIN']}><AuditoriaPage /></RequireRole>} />
          <Route path="/configuracion" element={<RequireRole roles={['ADMIN']}><ConfiguracionPage /></RequireRole>} />
          <Route
            path="/usuarios"
            element={
              <RequireRole roles={['ADMIN']}>
                <Usuarios />
              </RequireRole>
            }
          />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default App
