locals {
  azs       = slice(data.aws_availability_zones.available.names, 0, 2)
  cidrs     = ["10.42.0.0/24", "10.42.1.0/24"]
  image_uri = "${aws_ecr_repository.app.repository_url}:${var.image_tag}"
  tags      = { Application = "Safarnama", ManagedBy = "Terraform" }
}

data "aws_availability_zones" "available" {
  state = "available"
}
data "aws_ami" "al2023" {
  most_recent = true
  owners      = ["amazon"]
  filter {
    name   = "name"
    values = ["al2023-ami-2023.*-x86_64"]
  }
  filter {
    name   = "architecture"
    values = ["x86_64"]
  }
  filter {
    name   = "virtualization-type"
    values = ["hvm"]
  }
}

resource "aws_ecr_repository" "app" {
  name                 = "${var.name_prefix}-app"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
  tags = local.tags
}
resource "aws_vpc" "app" {
  cidr_block           = "10.42.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = merge(local.tags, { Name = "${var.name_prefix}-vpc" })
}
resource "aws_internet_gateway" "app" {
  vpc_id = aws_vpc.app.id
  tags   = local.tags
}
resource "aws_subnet" "public" {
  count                   = 2
  vpc_id                  = aws_vpc.app.id
  cidr_block              = local.cidrs[count.index]
  availability_zone       = local.azs[count.index]
  map_public_ip_on_launch = true
  tags                    = merge(local.tags, { Name = "${var.name_prefix}-public-${count.index + 1}" })
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.app.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.app.id
  }
  tags = local.tags
}
resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "alb" {
  name   = "${var.name_prefix}-alb"
  vpc_id = aws_vpc.app.id
  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = local.tags
}
resource "aws_security_group" "app" {
  name   = "${var.name_prefix}-app"
  vpc_id = aws_vpc.app.id
  ingress {
    from_port       = 3000
    to_port         = 3000
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = local.tags
}

resource "aws_ebs_volume" "database" {
  availability_zone = local.azs[0]
  size              = var.database_volume_gib
  type              = "gp3"
  encrypted         = true
  tags              = merge(local.tags, { Name = "${var.name_prefix}-sqlite-data" })

  lifecycle {
    prevent_destroy = true
  }
}
resource "aws_cloudwatch_log_group" "app" {
  name              = "/safarnama/app"
  retention_in_days = 30
  tags              = local.tags
}
resource "aws_iam_role" "app" {
  name = "${var.name_prefix}-instance"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }] })
  tags = local.tags
}
resource "aws_iam_role_policy_attachment" "ecr" {
  role       = aws_iam_role.app.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly"
}
resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.app.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}
resource "aws_iam_role_policy" "runtime" {
  name = "${var.name_prefix}-runtime"
  role = aws_iam_role.app.id
  policy = jsonencode({
    Version = "2012-10-17",
    Statement = concat([
      { Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = values(var.app_secrets) },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:DescribeLogStreams", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.app.arn}:*" }
    ], var.initial_database_s3_object_arn == "" ? [] : [{ Effect = "Allow", Action = ["s3:GetObject"], Resource = var.initial_database_s3_object_arn }])
  })
}
resource "aws_iam_instance_profile" "app" {
  name = "${var.name_prefix}-instance"
  role = aws_iam_role.app.name
}

resource "aws_instance" "app" {
  ami                         = data.aws_ami.al2023.id
  instance_type               = var.instance_type
  subnet_id                   = aws_subnet.public[0].id
  vpc_security_group_ids      = [aws_security_group.app.id]
  iam_instance_profile        = aws_iam_instance_profile.app.name
  associate_public_ip_address = true
  monitoring                  = true
  user_data = templatefile("${path.module}/user_data.sh.tftpl", {
    aws_region = var.aws_region, image_uri = local.image_uri,
    database_volume_id = aws_ebs_volume.database.id,
    allowed_origins = var.allowed_origins,
    app_secrets_json = jsonencode(var.app_secrets),
    initial_database_s3 = var.initial_database_s3_uri,
    log_group = aws_cloudwatch_log_group.app.name
  })
  root_block_device {
    volume_type           = "gp3"
    volume_size           = 20
    encrypted             = true
    delete_on_termination = true
  }
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }
  tags = merge(local.tags, { Name = "${var.name_prefix}-app" })
  depends_on = [aws_iam_role_policy_attachment.ecr, aws_iam_role_policy_attachment.ssm, aws_iam_role_policy.runtime]
}
resource "aws_volume_attachment" "database" {
  device_name = "/dev/sdf"
  volume_id   = aws_ebs_volume.database.id
  instance_id = aws_instance.app.id
}

resource "aws_lb" "app" {
  name               = "${var.name_prefix}-web"
  load_balancer_type = "application"
  internal           = false
  security_groups    = [aws_security_group.alb.id]
  subnets            = aws_subnet.public[*].id
  tags               = local.tags
}
resource "aws_lb_target_group" "app" {
  name        = "${var.name_prefix}-web"
  port        = 3000
  protocol    = "HTTP"
  target_type = "instance"
  vpc_id      = aws_vpc.app.id
  health_check {
    path     = "/api/health"
    matcher  = "200"
    interval = 30
  }
  tags = local.tags
}
resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.app.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type = "redirect"
    redirect {
      port        = "443"
      protocol    = "HTTPS"
      status_code = "HTTP_301"
    }
  }
}
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.app.arn
  port              = 443
  protocol          = "HTTPS"
  certificate_arn   = var.certificate_arn
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app.arn
  }
}
resource "aws_lb_target_group_attachment" "app" {
  target_group_arn = aws_lb_target_group.app.arn
  target_id        = aws_instance.app.id
  port             = 3000
  depends_on       = [aws_volume_attachment.database]
}

resource "aws_backup_vault" "database" {
  name = "${var.name_prefix}-database"
  tags = local.tags
}
resource "aws_backup_plan" "database" {
  name = "${var.name_prefix}-daily-db"
  rule {
    rule_name         = "daily-14-day-retention"
    target_vault_name = aws_backup_vault.database.name
    schedule          = "cron(0 3 * * ? *)"
    lifecycle {
      delete_after = 14
    }
  }
  tags = local.tags
}
resource "aws_iam_role" "backup" {
  name = "${var.name_prefix}-backup"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "backup.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy_attachment" "backup" {
  role       = aws_iam_role.backup.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup"
}
resource "aws_backup_selection" "database" {
  name         = "${var.name_prefix}-sqlite-volume"
  iam_role_arn = aws_iam_role.backup.arn
  plan_id      = aws_backup_plan.database.id
  resources    = [aws_ebs_volume.database.arn]
  depends_on   = [aws_iam_role_policy_attachment.backup]
}
resource "aws_cloudwatch_metric_alarm" "instance_recovery" {
  alarm_name          = "${var.name_prefix}-system-recovery"
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_System"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 2
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  alarm_actions       = ["arn:aws:automate:${var.aws_region}:ec2:recover"]
  dimensions          = { InstanceId = aws_instance.app.id }
  tags                = local.tags
}
