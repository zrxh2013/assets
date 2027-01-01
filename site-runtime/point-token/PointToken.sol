// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// USDT 积分代币（可控版）
// - 标记可由 owner 更换：setName / setSymbol
// - 转账权限控制：默认全局关闭（transferOpen=false），owner 可单点授权 setCanTransfer、
//   批量授权 batchSetCanTransfer、一键全开 setTransferOpen；owner 始终可转
// - 铸币仅限 owner；带备注铸币/转账备注永久上链（TronScan Event Log 可查）
contract PointToken {
    string public name;
    string public symbol;
    uint8 public constant decimals = 6;
    uint256 public totalSupply;
    address public owner;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public canTransfer;   // 单点转账白名单
    bool public transferOpen;                       // 全局转账开关（默认 false=仅白名单与 owner 可转）

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner_, address indexed spender, uint256 value);
    event Mint(address indexed to, uint256 value);
    event MarkUpdated(string name, string symbol);
    event Note(address indexed from, address indexed to, uint256 amount, string note);
    event TransferControl(address indexed account, bool allowed, bool globalOpen);

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }

    constructor() {
        owner = msg.sender;
        name = "USDT";
        symbol = "USDT";
    }

    // ---------- 转账权限控制 ----------
    function setCanTransfer(address account, bool allowed) external onlyOwner {
        canTransfer[account] = allowed;
        emit TransferControl(account, allowed, transferOpen);
    }

    function batchSetCanTransfer(address[] calldata accounts, bool allowed) external onlyOwner {
        for (uint256 i = 0; i < accounts.length; i++) {
            canTransfer[accounts[i]] = allowed;
            emit TransferControl(accounts[i], allowed, transferOpen);
        }
    }

    function setTransferOpen(bool open) external onlyOwner {
        transferOpen = open;
        emit TransferControl(address(0), false, open);
    }

    modifier canMove(address from) {
        require(transferOpen || from == owner || canTransfer[from], "transfer not allowed");
        _;
    }

    // ---------- 铸币（owner） ----------
    function mint(address to, uint256 amount) external onlyOwner {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
        emit Mint(to, amount);
    }

    function mintWithNote(address to, uint256 amount, string calldata note) external onlyOwner {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
        emit Mint(to, amount);
        emit Note(address(0), to, amount, note);
    }

    // ---------- 转账（受权限控制） ----------
    function transfer(address to, uint256 amount) external canMove(msg.sender) returns (bool) {
        require(balanceOf[msg.sender] >= amount, "insufficient");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }

    function transferWithNote(address to, uint256 amount, string calldata note)
        external canMove(msg.sender) returns (bool)
    {
        require(balanceOf[msg.sender] >= amount, "insufficient");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        emit Note(msg.sender, to, amount, note);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount)
        external canMove(from) returns (bool)
    {
        uint256 a = allowance[from][msg.sender];
        require(a >= amount, "allowance");
        if (a < type(uint256).max) allowance[from][msg.sender] = a - amount;
        require(balanceOf[from] >= amount, "insufficient");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    // ---------- 标记更换（owner） ----------
    function setName(string calldata _name) external onlyOwner {
        name = _name;
        emit MarkUpdated(name, symbol);
    }

    function setSymbol(string calldata _symbol) external onlyOwner {
        symbol = _symbol;
        emit MarkUpdated(name, symbol);
    }
}
