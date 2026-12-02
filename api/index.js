const express = require("express");
const fs = require("fs");
const path = require("path");
const cors = require("cors");

const app = express();

app.use(express.json({ limit: "1mb" }));
app.use(cors());
app.use(express.static(path.join(__dirname, "../frontend")));

// Mantém o arquivo de dados no local em que ele já existe no projeto.
const DB_FILE = path.join(__dirname, "../backend/db.json");

function readDB() {
  if (!fs.existsSync(DB_FILE)) {
    return { usuarios: [], pacientes: [], triagens: [], consultas: [], estoque: [], movimentacoes: [] };
  }

  const db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  db.usuarios ||= [];
  db.pacientes ||= [];
  db.triagens ||= [];
  db.consultas ||= [];
  db.estoque ||= [];
  db.movimentacoes ||= [];
  return db;
}

function writeDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), "utf8");
}

// LOGIN
app.post("/login", (req, res) => {
  const db = readDB();
  const usuario = String(req.body.usuario || "").trim();
  const senha = String(req.body.senha || "");

  const user = db.usuarios.find(u => u.usuario === usuario && u.senha === senha);

  if (!user) {
    return res.status(401).json({ erro: "Login inválido" });
  }

  // Nunca devolve a senha ao navegador.
  return res.json({ usuario: user.usuario, tipo: user.tipo });
});

// ATENDIMENTO
app.post("/atendimento", (req, res) => {
  const db = readDB();
  const paciente = {
    id: Date.now(),
    nome: req.body.nome,
    cpf: req.body.cpf,
    tipo: req.body.tipo,
    status: "triagem",
    createdAt: new Date().toISOString()
  };

  db.pacientes.push(paciente);
  writeDB(db);
  res.json(paciente);
});

// TRIAGEM
app.post("/triagem", (req, res) => {
  const db = readDB();
  let risco = req.body.risco;

  if (req.body.temperatura >= 39) risco = "vermelho";
  else if (req.body.temperatura >= 38) risco = "amarelo";
  else if (!risco) risco = "verde";

  const triagem = {
    id: Date.now(),
    nome: req.body.nome,
    sintoma: req.body.sintoma,
    temperatura: req.body.temperatura,
    alergia: req.body.alergia,
    observacao: req.body.observacao,
    risco,
    status: "aguardando_medico",
    createdAt: new Date().toISOString()
  };

  db.triagens.push(triagem);
  writeDB(db);
  res.json(triagem);
});

app.get("/triagens", (req, res) => {
  res.json(readDB().triagens);
});

app.get("/lista-medicacoes", (req, res) => {
  res.json([
    "Dipirona", "Paracetamol", "Ibuprofeno", "Amoxicilina",
    "Azitromicina", "Loratadina", "Omeprazol", "Buscopan",
    "Dramin", "Soro fisiológico"
  ]);
});

// CONSULTAS E PRESCRIÇÕES
app.post("/consulta", (req, res) => {
  const db = readDB();
  const consulta = {
    id: Date.now(),
    paciente: req.body.paciente,
    diagnostico: req.body.diagnostico,
    medicacao: req.body.medicacao,
    obs: req.body.obs,
    createdAt: new Date().toISOString()
  };

  db.consultas.push(consulta);
  writeDB(db);
  res.json(consulta);
});

app.get("/medicacoes", (req, res) => {
  res.json(readDB().consultas);
});

// ALMOXARIFADO: consulta do estoque e do histórico.
app.get("/estoque", (req, res) => {
  const db = readDB();
  res.json({
    itens: db.estoque,
    movimentacoes: db.movimentacoes.slice(-100).reverse()
  });
});

// ALMOXARIFADO: cadastro de medicamento ou material.
app.post("/estoque", (req, res) => {
  const db = readDB();
  const nome = String(req.body.nome || "").trim();
  const tipo = String(req.body.tipo || "").trim();
  const categoria = String(req.body.categoria || "").trim();
  const unidade = String(req.body.unidade || "").trim();
  const quantidade = Number(req.body.quantidade);
  const minimo = Number(req.body.minimo);
  const validade = String(req.body.validade || "").trim();
  const lote = String(req.body.lote || "").trim();
  const fornecedor = String(req.body.fornecedor || "").trim();

  if (!nome || !["Medicamento", "Material hospitalar"].includes(tipo) ||
      !unidade || !Number.isInteger(quantidade) || quantidade < 0 ||
      !Number.isInteger(minimo) || minimo < 0) {
    return res.status(400).json({ erro: "Confira nome, tipo, unidade, quantidade e estoque mínimo." });
  }

  const duplicado = db.estoque.some(item =>
    item.nome.toLowerCase() === nome.toLowerCase() &&
    item.tipo === tipo &&
    (item.lote || "") === lote
  );
  if (duplicado) {
    return res.status(409).json({ erro: "Já existe um item com esse nome, tipo e lote. Use a opção de entrada." });
  }

  const item = {
    id: Date.now(),
    nome,
    tipo,
    categoria,
    unidade,
    quantidade,
    minimo,
    validade,
    lote,
    fornecedor,
    atualizadoEm: new Date().toISOString()
  };

  db.estoque.push(item);
  if (quantidade > 0) {
    db.movimentacoes.push({
      id: Date.now() + 1,
      itemId: item.id,
      itemNome: item.nome,
      tipo: "Entrada inicial",
      quantidade,
      observacao: "Cadastro inicial do item",
      createdAt: new Date().toISOString()
    });
  }

  writeDB(db);
  res.status(201).json(item);
});

// ALMOXARIFADO: entrada de quantidade em item existente.
app.post("/estoque/entrada", (req, res) => {
  movimentarEstoque(req, res, "entrada");
});

// ALMOXARIFADO: saída de quantidade em item existente.
app.post("/estoque/saida", (req, res) => {
  movimentarEstoque(req, res, "saida");
});

function movimentarEstoque(req, res, operacao) {
  const db = readDB();
  const id = Number(req.body.itemId);
  const quantidade = Number(req.body.quantidade);
  const observacao = String(req.body.observacao || "").trim();

  if (!Number.isFinite(id) || !Number.isInteger(quantidade) || quantidade <= 0) {
    return res.status(400).json({ erro: "Selecione um item e informe uma quantidade inteira maior que zero." });
  }

  const item = db.estoque.find(produto => Number(produto.id) === id);
  if (!item) return res.status(404).json({ erro: "Item não encontrado." });

  if (operacao === "saida" && item.quantidade < quantidade) {
    return res.status(400).json({ erro: "Estoque insuficiente para essa saída." });
  }

  item.quantidade += operacao === "entrada" ? quantidade : -quantidade;
  item.atualizadoEm = new Date().toISOString();

  const movimento = {
    id: Date.now(),
    itemId: item.id,
    itemNome: item.nome,
    tipo: operacao === "entrada" ? "Entrada" : "Saída",
    quantidade,
    observacao,
    createdAt: new Date().toISOString()
  };

  db.movimentacoes.push(movimento);
  writeDB(db);
  res.json({ item, movimento });
});

module.exports = app;
